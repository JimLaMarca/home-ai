import type http from "node:http";
import type { ErrorResponse } from "./protocol.ts";

export function sendJson(response: http.ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

export function sendError(response: http.ServerResponse, status: number, error: string): void {
  sendJson(response, status, { error } satisfies ErrorResponse);
}
