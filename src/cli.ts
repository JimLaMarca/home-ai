// Terminal chat. Wires the pieces together:
//   start the MCP server -> fill the registry from it -> read a line -> run the agent -> print.
//
// One process = one run: one run ID, one log file, and the 30-minute cap covers the session.

import path from "node:path";
import readline from "node:readline/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { runAgent } from "./harness/agent.ts";
import { config } from "./harness/config.ts";
import { describeError, Logger } from "./harness/logger.ts";
import type { Message } from "./harness/ollama.ts";
import { registerMcpTools, ToolRegistry } from "./harness/registry.ts";

const SYSTEM_PROMPT = `You are a helpful assistant running on the user's own computer.
You can see the user's docs folder (${config.docsRoot}): list_files shows what is in it and
read_file reads a file. When the question is about the user's files, look for yourself with
list_files rather than asking the user for file names. Paths are relative to that folder.
If a read fails, say what went wrong rather than guessing the contents.
You have no clock of your own: use get_time for anything that depends on the current date or time.`;

const logger = new Logger(config.logDir);
logger.log("run_start", {
  model: config.model,
  maxTurns: config.maxTurns,
  modelTimeoutMs: config.modelTimeoutMs,
  toolTimeoutMs: config.toolTimeoutMs,
  runCapMs: config.runCapMs,
});

// The run-wide cap. Aborting this signal cancels whatever is in flight: model call, tool call,
// or the prompt waiting for input.
const run = new AbortController();
const capTimer = setTimeout(
  () => run.abort(new Error(`Run reached its ${config.runCapMs / 60_000}-minute cap.`)),
  config.runCapMs,
);

// Start the tool server as a child process and connect to it over stdio.
const client = new Client({ name: "home-ai-harness", version: "0.1.0" });
const transport = new StdioClientTransport({
  command: process.execPath, // this same node binary
  args: [path.resolve(import.meta.dirname, "server/tools-server.ts")],
  env: { ...getDefaultEnvironment(), HOME_AI_DOCS: config.docsRoot },
  stderr: "ignore", // the server's stderr is diagnostics only
});

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const inputClosed = new AbortController();
rl.on("close", () => inputClosed.abort()); // Ctrl+D
rl.on("SIGINT", () => rl.close()); // Ctrl+C

try {
  await client.connect(transport);
  const registry = new ToolRegistry();
  await registerMcpTools(registry, client, config.toolTimeoutMs);
  logger.log("tools_loaded", { tools: registry.names() });

  console.log(`home-ai · ${config.model} · tools: ${registry.names().join(", ")}`);
  console.log(`run ${logger.runId} · log: ${path.relative(process.cwd(), logger.file)}`);
  console.log(`Type a question. /reset clears the conversation, /exit quits.\n`);

  const messages: Message[] = [{ role: "system", content: SYSTEM_PROMPT }];

  while (true) {
    let input: string;
    try {
      input = (await rl.question("you › ", { signal: AbortSignal.any([run.signal, inputClosed.signal]) })).trim();
    } catch {
      break; // input closed or run cap reached
    }
    if (!input) continue;
    if (input === "/exit") break;
    if (input === "/reset") {
      messages.length = 1;
      logger.log("reset");
      console.log("(conversation cleared)\n");
      continue;
    }

    logger.log("user_message", { chars: input.length });
    const checkpoint = messages.length;
    messages.push({ role: "user", content: input });
    try {
      const answer = await runAgent(messages, {
        host: config.ollamaHost,
        model: config.model,
        maxTurns: config.maxTurns,
        modelTimeoutMs: config.modelTimeoutMs,
        toolTimeoutMs: config.toolTimeoutMs,
        runSignal: run.signal,
        registry,
        logger,
        onToolCall: (name, args) => console.log(`  ↳ ${name} ${JSON.stringify(args)}`),
      });
      console.log(`\nai › ${answer}\n`);
    } catch (err) {
      // Roll back this question so a half-finished exchange doesn't confuse the next one.
      messages.length = checkpoint;
      console.log(`\n[error] ${describeError(err)}\n`);
      if (run.signal.aborted) break;
    }
  }
} catch (err) {
  logger.log("fatal", { error: describeError(err) });
  console.error(`[fatal] ${describeError(err)}`);
  process.exitCode = 1;
} finally {
  if (run.signal.aborted) console.log(`[stopped] ${describeError(run.signal.reason)}`);
  logger.log("run_end", { capReached: run.signal.aborted });
  clearTimeout(capTimer);
  rl.close();
  await client.close();
}
