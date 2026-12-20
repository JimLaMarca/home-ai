// A thin client for Ollama's /api/chat. Just fetch, no SDK.
//
// Tool calling with Ollama works like this:
//   - You send `tools`: a list of { type: "function", function: { name, description, parameters } }
//     where `parameters` is a JSON Schema.
//   - If the model wants a tool, the reply's message has `tool_calls` instead of (or alongside)
//     text content.
//   - You run the tool and append { role: "tool", tool_name, content } to the history, then call
//     the model again. When a reply has no tool_calls, that's the final answer.

export type ToolCall = {
  function: { name: string; arguments: Record<string, unknown> | string };
};

export type Message = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  thinking?: string; // gpt-oss returns its reasoning here
  tool_calls?: ToolCall[];
  tool_name?: string; // set on role: "tool" messages
};

export type ToolSpec = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type ChatResponse = {
  message: Message;
  done_reason?: string;
  prompt_eval_count?: number; // input tokens
  eval_count?: number; // output tokens
};

export async function chat(opts: {
  host: string;
  model: string;
  messages: Message[];
  tools: ToolSpec[];
  signal: AbortSignal; // carries the per-call timeout and the run cap
}): Promise<ChatResponse> {
  const res = await fetch(`${opts.host}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: opts.model,
      messages: opts.messages,
      tools: opts.tools,
      stream: false, // one JSON reply; simpler to reason about than a token stream
    }),
    signal: opts.signal,
  });
  if (!res.ok) throw new Error(`Ollama returned HTTP ${res.status}: ${await res.text()}`);
  return (await res.json()) as ChatResponse;
}
