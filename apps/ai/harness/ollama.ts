// A thin client for Ollama's /api/chat. Just fetch, no SDK.
//
// How tool calling works with Ollama:
//   - You send `tools`: a list of { type: "function", function: { name, description, parameters } }
//     where `parameters` is a JSON Schema.
//   - If the model wants a tool, the reply's message has `tool_calls` instead of (or alongside)
//     text content.
//   - You run the tool, add { role: "tool", tool_name, content } to the history, and call the
//     model again. When a reply has no tool_calls, that's the final answer.

export type ToolCall = {
  function: { name: string; arguments: Record<string, unknown> | string };
};

export type Message = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  /**
   * gpt-oss puts its reasoning here
   */
  thinking?: string;
  tool_calls?: ToolCall[];
  /**
   * set on role: "tool" messages
   */
  tool_name?: string;
};

export type ToolSpec = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type ChatResponse = {
  message: Message;
  done_reason?: string;
  /**
   * input tokens
   */
  prompt_eval_count?: number;
  /**
   * output tokens
   */
  eval_count?: number;
};

type ChatRequest = {
  host: string;
  model: string;
  messages: Message[];
  tools: ToolSpec[];
  /**
   * whether the model reasons before it answers
   */
  think: boolean;
  /**
   * carries the per-call timeout and the run cap
   */
  signal: AbortSignal;
};

/**
 * Sends the conversation and the tool specs to the model.
 *
 * @returns the model's reply: either text (the answer) or tool calls, plus token counts
 * @throws if Ollama isn't reachable, returns an error, or the signal fires
 */
export async function callOllamaChat(request: ChatRequest): Promise<ChatResponse> {
  const response = await fetch(`${request.host}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: request.model,
      messages: request.messages,
      tools: request.tools,
      think: request.think,
      stream: false, // one JSON reply, which is simpler to work with than a stream of tokens
      // Ollama's default is 5 minutes, the same as the wait for an approval. Reloading the model and
      // rereading a long chat can take 2 minutes, so keep it in memory past that wait.
      keep_alive: "10m",
    }),
    signal: request.signal,
  });
  if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}: ${await response.text()}`);
  return (await response.json()) as ChatResponse;
}
