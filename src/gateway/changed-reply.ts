import type http from "node:http";

/**
 * Sends an app's JSON reply with something added by home, like people's calendars. A reply that isn't JSON, or that
 * can't be changed, goes through as it is.
 */
export async function sendChangedReply(
  appResponse: http.IncomingMessage,
  response: http.ServerResponse,
  change: (body: unknown) => Promise<unknown>,
): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of appResponse) chunks.push(chunk as Buffer);
  let body = Buffer.concat(chunks);
  if (appResponse.statusCode === 200) {
    try {
      body = Buffer.from(JSON.stringify(await change(JSON.parse(body.toString("utf8")))));
    } catch (error) {
      console.error(`[gateway] couldn't add to an app's reply: ${(error as Error).message}`);
    }
  }
  const headers = { ...appResponse.headers };
  for (const name of ["connection", "transfer-encoding", "etag", "last-modified"]) delete headers[name];
  response.writeHead(appResponse.statusCode ?? 502, {
    ...headers,
    "cache-control": "no-store",
    "content-length": body.length,
  });
  response.end(body);
}
