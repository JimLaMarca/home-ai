// A chat session is one "run": one run ID, one log file, one conversation, and one run-wide
// time cap. The terminal chat has one session per process. The web UI keeps one per signed-in
// user, and replaces it on "new chat" or when it reaches its cap.
//
// This is the piece both front ends share, so the CLI and the web page behave the same way.

import { runAgent, type AgentEvents } from "./agent.ts";
import type { Config } from "./config.ts";
import { Logger } from "./logger.ts";
import type { Message } from "./ollama.ts";
import type { ToolRegistry } from "./registry.ts";

export class BusyError extends Error {}
export class RunEndedError extends Error {}

function buildSystemPrompt(config: Config): string {
  return `You are a helpful assistant running on the user's own computer.
You can see the user's docs folder (${config.docsRoot}): list_files shows what is in it and
read_file reads a file. When the question is about the user's files, look for yourself with
list_files rather than asking the user for file names. Paths are relative to that folder.
If a read fails, say what went wrong rather than guessing the contents.
You have no clock of your own: use get_time for anything that depends on the current date or time.`;
}

export class ChatSession {
  readonly logger: Logger;
  readonly startedAt = new Date();
  #config: Config;
  #registry: ToolRegistry;
  #messages: Message[];
  #run = new AbortController();
  #capTimer: NodeJS.Timeout;
  #busy = false;
  #closed = false;
  /**
   * The signed-in user this run belongs to; null for the terminal chat or open local mode.
   */
  readonly user: string | null;

  constructor(registry: ToolRegistry, config: Config, user: string | null = null) {
    this.#config = config;
    this.#registry = registry;
    this.user = user;
    this.#messages = [{ role: "system", content: buildSystemPrompt(config) }];
    this.logger = new Logger(config.logDir);
    this.logger.log("run_start", {
      user,
      model: config.model,
      tools: registry.listToolNames(),
      maxTurns: config.maxTurns,
      modelTimeoutMs: config.modelTimeoutMs,
      toolTimeoutMs: config.toolTimeoutMs,
      runCapMs: config.runCapMs,
    });
    // Aborting this cancels whatever is in flight: model call, tool call, or waiting for input.
    this.#capTimer = setTimeout(
      () => this.#run.abort(new RunEndedError(`Run reached its ${config.runCapMs / 60_000}-minute cap.`)),
      config.runCapMs,
    );
    this.#capTimer.unref(); // don't keep the process alive just for this timer
  }

  get runId(): string {
    return this.logger.runId;
  }
  /**
   * Aborted when the run reaches its cap or is closed.
   */
  get signal(): AbortSignal {
    return this.#run.signal;
  }
  get ended(): boolean {
    return this.#closed || this.#run.signal.aborted;
  }
  get busy(): boolean {
    return this.#busy;
  }

  /**
   * Runs the agent on one message. If anything goes wrong, the question is taken back out of
   * the conversation, so a half-finished exchange doesn't confuse the next one.
   *
   * @param input the user's message
   * @param events optional callbacks for tool calls as they happen
   * @returns the model's final answer
   * @throws BusyError if a message is already in progress, RunEndedError if the run has ended
   */
  async ask(input: string, events: AgentEvents = {}): Promise<string> {
    if (this.ended) throw new RunEndedError("This run has ended. Start a new chat.");
    if (this.#busy) throw new BusyError("Still working on the previous message.");
    this.#busy = true;

    this.logger.log("user_message", { chars: input.length });
    const checkpoint = this.#messages.length;
    this.#messages.push({ role: "user", content: input });
    try {
      return await runAgent(this.#messages, {
        host: this.#config.ollamaHost,
        model: this.#config.model,
        maxTurns: this.#config.maxTurns,
        modelTimeoutMs: this.#config.modelTimeoutMs,
        toolTimeoutMs: this.#config.toolTimeoutMs,
        runSignal: this.#run.signal,
        registry: this.#registry,
        logger: this.logger,
        ...events,
      });
    } catch (error) {
      // Roll back this question so a half-finished exchange doesn't confuse the next one.
      this.#messages.length = checkpoint;
      throw error;
    } finally {
      this.#busy = false;
    }
  }

  /**
   * Forgets the conversation but keeps the same run.
   */
  reset(): void {
    this.#messages.length = 1;
    this.logger.log("reset");
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#capTimer);
    this.logger.log("run_end", { capReached: this.#run.signal.reason instanceof RunEndedError });
    if (!this.#run.signal.aborted) this.#run.abort(new RunEndedError("Run closed."));
  }
}
