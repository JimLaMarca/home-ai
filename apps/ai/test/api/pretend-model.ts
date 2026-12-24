import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Message } from "../../harness/model-client.ts";

/**
 * A pretend Ollama. Ask it to "use some_tool" and it calls that tool, then answers with what the tool said. Ask it
 * to "wait" and it only answers after release(). Anything else gets repeated back.
 */
export async function startPretendModel() {
  let release = () => {};
  let released = Promise.resolve();
  const hold = () => {
    ({ promise: released, resolve: release } = Promise.withResolvers<void>());
  };

  const server = http.createServer(async (request, response) => {
    if (request.method === "GET") return void response.end("{}"); // the server status asking what's loaded
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const { messages } = JSON.parse(Buffer.concat(chunks).toString()) as { messages: Message[] };
    const last = messages.at(-1)!;
    if (last.content.startsWith("wait")) await released;
    const toolName = last.role === "user" ? /\buse (\w+)/.exec(last.content)?.[1] : undefined;
    const message = toolName
      ? { role: "assistant", content: "", tool_calls: [{ function: { name: toolName, arguments: {} } }] }
      : { role: "assistant", content: `answer: ${last.content}` };
    response.end(JSON.stringify({ message, done_reason: "stop" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    hold,
    release: () => release(),
    close: () => server.close().closeAllConnections(),
  };
}
