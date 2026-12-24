// The one place that talks to the model. The agent loop calls callModel() and doesn't know which
// program runs the model: ollama.ts, openai.ts and anthropic.ts each translate to what theirs expects.

import type Anthropic from "@anthropic-ai/sdk";
import { callAnthropic } from "./anthropic.ts";
import { callOllama } from "./ollama.ts";
import { callOpenAi } from "./openai.ts";

export type ToolCall = {
  function: { name: string; arguments: Record<string, unknown> | string };
};

export type Message = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  /**
   * The model's reasoning, for models that show it
   */
  thinking?: string;
  tool_calls?: ToolCall[];
  /**
   * set on role: "tool" messages
   */
  tool_name?: string;
  /**
   * Haiku's reply exactly as it came, with its reasoning. It has to go back unchanged.
   */
  haikuReply?: Anthropic.ContentBlock[];
};

export type ToolSpec = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

/**
 * Which model to use and where it runs.
 */
export type ModelSettings = {
  /**
   * "ollama" for Ollama's own API. "openai" for anything that speaks the OpenAI chat format, like
   * oMLX or LM Studio. "anthropic" is Haiku, which doesn't run on this computer.
   */
  api: "ollama" | "openai" | "anthropic";
  /**
   * Like "http://127.0.0.1:11434", without a path
   */
  url: string;
  name: string;
  /**
   * Only for Haiku
   */
  apiKey?: string;
  /**
   * How many tokens the conversation and the answer can take up together
   */
  contextTokens: number;
  /**
   * Whether the model reasons before it answers. Left out, the model does what it does by default.
   */
  think?: boolean;
  /**
   * 0 gives the same answer every time, as far as the runner allows. Left out, the model's default.
   */
  temperature?: number;
};

export type ModelRequest = {
  settings: ModelSettings;
  messages: Message[];
  tools: ToolSpec[];
  /**
   * carries the per-call timeout and the run cap
   */
  signal: AbortSignal;
};

export type ModelReply = {
  message: Message;
  doneReason?: string;
  inputTokens?: number;
  outputTokens?: number;
  /**
   * Where the time went, for runners that say
   */
  timing?: { loadMs?: number; promptMs?: number; outputMs?: number };
};

/**
 * The model's program crashed, ran out of memory, or isn't answering at all. Worth one more try,
 * since it usually starts again by itself.
 */
export class RunnerDownError extends Error {}

/**
 * Sends the conversation and the tool specs to the model.
 *
 * @returns the model's reply: either text (the answer) or tool calls, plus token counts
 * @throws RunnerDownError if the model's program is down or out of memory
 * @throws if it returns any other error, or the signal fires
 */
export function callModel(request: ModelRequest): Promise<ModelReply> {
  switch (request.settings.api) {
    case "ollama":
      return callOllama(request);
    case "openai":
      return callOpenAi(request);
    case "anthropic":
      return callAnthropic(request);
  }
}

/**
 * What runners say when they've crashed or run out of memory. There's no error code for it.
 */
const RUNNER_DOWN_PATTERN =
  /out of memory|insufficient memory|requires more system memory|runner.{0,40}(stopped|terminated|exited)|llama-server.{0,40}(stopped|terminated|exited)|failed to allocate|unable to allocate|memory (limit|pressure)|prefill.{0,40}memory/i;

/**
 * Posts JSON to the model's program and reads the JSON reply.
 *
 * @param runnerName for error messages, like "Ollama"
 * @throws RunnerDownError if it can't be reached, crashed, or ran out of memory
 */
export async function postToRunner(
  runnerName: string,
  url: string,
  body: unknown,
  signal: AbortSignal,
): Promise<unknown> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    text = await response.text();
  } catch (error) {
    if (signal.aborted) throw error; // stopped or timed out, which isn't a crash
    throw new RunnerDownError(`${runnerName} isn't answering at ${new URL(url).origin}.`, { cause: error });
  }
  if (response.ok) return JSON.parse(text);
  const message = `${runnerName} returned HTTP ${response.status}: ${text}`;
  throw RUNNER_DOWN_PATTERN.test(text) ? new RunnerDownError(message) : new Error(message);
}
