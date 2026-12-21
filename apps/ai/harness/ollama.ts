// A thin client for Ollama's /api/chat. Just fetch, no SDK.
//
// How tool calling works with Ollama:
//   - You send `tools`: a list of { type: "function", function: { name, description, parameters } }
//     where `parameters` is a JSON Schema.
//   - If the model wants a tool, the reply's message has `tool_calls` instead of (or alongside)
//     text content.
//   - You run the tool, add { role: "tool", tool_name, content } to the history, and call the
//     model again. When a reply has no tool_calls, that's the final answer.

import { postToRunner, type Message, type ModelReply, type ModelRequest } from "./model-client.ts";

type OllamaReply = {
  message: Message;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  // all in nanoseconds
  load_duration?: number;
  prompt_eval_duration?: number;
  eval_duration?: number;
};

/**
 * Sends one request to Ollama. callModel in model-client.ts explains what comes back.
 */
export async function callOllama({ settings, messages, tools, signal }: ModelRequest): Promise<ModelReply> {
  const reply = (await postToRunner(
    "Ollama",
    `${settings.url}/api/chat`,
    {
      model: settings.name,
      messages,
      tools,
      stream: false, // one JSON reply, which is simpler to work with than a stream of tokens
      ...(settings.think === undefined ? {} : { think: settings.think }),
      options: {
        // Always send the same size: Ollama reloads the whole model when it changes.
        num_ctx: settings.contextTokens,
        ...(settings.temperature === undefined ? {} : { temperature: settings.temperature }),
      },
      // Ollama's default is 5 minutes, the same as the wait for an approval. Reloading the model and
      // rereading a long chat can take 2 minutes, so keep it in memory past that wait.
      keep_alive: "10m",
    },
    signal,
  )) as OllamaReply;
  return {
    message: reply.message,
    doneReason: reply.done_reason,
    inputTokens: reply.prompt_eval_count,
    outputTokens: reply.eval_count,
    timing: {
      loadMs: toMilliseconds(reply.load_duration),
      promptMs: toMilliseconds(reply.prompt_eval_duration),
      outputMs: toMilliseconds(reply.eval_duration),
    },
  };
}

function toMilliseconds(nanoseconds: number | undefined): number | undefined {
  return nanoseconds === undefined ? undefined : Math.round(nanoseconds / 1e6);
}
