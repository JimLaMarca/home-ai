import http from "node:http";
import type { AddressInfo } from "node:net";
import type { ModelSettings } from "../../harness/model-client.ts";

type Block = { type: string; [key: string]: unknown };
export type HaikuRequest = {
  authorization: string | undefined;
  model: string;
  system: string;
  tools: { name: string }[];
  messages: { role: string; content: Block[] }[];
  output_config: { effort: string };
};
type PretendReply = { status?: number; body: unknown };

/**
 * A pretend Anthropic, so tests cost nothing and nothing leaves this computer. Ask it to "use some_tool" and it calls
 * that tool, then answers with what the tool said. Anything in replies goes first.
 */
export async function startPretendHaiku() {
  const received: HaikuRequest[] = [];
  const replies: PretendReply[] = [];

  const server = http.createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString()) as HaikuRequest;
    received.push({ ...body, authorization: request.headers.authorization });
    const reply = replies.shift() ?? { body: answer(body) };
    response.writeHead(reply.status ?? 200, { "content-type": "application/json" });
    response.end(JSON.stringify(reply.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const settings: ModelSettings = {
    api: "anthropic",
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    name: "claude-haiku-5-5",
    apiKey: "pretend-key",
    contextTokens: 100_000,
  };
  return { received, replies, settings, close: () => server.close().closeAllConnections() };
}

function answer({ messages }: HaikuRequest) {
  const last = messages.at(-1)!.content.at(-1)!;
  const toolNames = [...String(last.text ?? "").matchAll(/\buse (\w+)/g)].map((match) => match[1]!);
  if (toolNames.length === 0) return makeReply([{ type: "text", text: `haiku: ${last.text ?? last.content}` }]);
  const calls = toolNames.map((name, index) => ({ type: "tool_use", id: `toolu_${index}`, name, input: {} }));
  return makeReply([{ type: "thinking", thinking: "", signature: "signed" }, ...calls], "tool_use");
}

export function makeReply(content: Block[], stopReason = "end_turn") {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content,
    stop_reason: stopReason,
    usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 5 },
  };
}
