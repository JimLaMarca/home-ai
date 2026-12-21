import type http from "node:http";
import type { ErrorResponse } from "./protocol.ts";

const MAX_BODY_BYTES = 64 * 1024;

export function sendJson(response: http.ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

export function sendError(response: http.ServerResponse, status: number, error: string): void {
  sendJson(response, status, { error } satisfies ErrorResponse);
}

/**
 * Reads a request's JSON body (up to 64 KB). Anything that isn't a JSON object comes back as {}.
 *
 * @returns the parsed body
 * @throws if the body is over 64 KB or isn't valid JSON (the request handler turns that into a 500)
 */
export async function readJsonBody(request: http.IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new Error("Request body too large");
    chunks.push(chunk as Buffer);
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
}

/**
 * The value if it's a string, otherwise "". For reading fields out of request bodies.
 */
export function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}
