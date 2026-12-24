import type http from "node:http";

/**
 * The address of the device that sent a request.
 *
 * @param behindProxy whether our own proxy is in front, which adds the real address at the end. Without one,
 *   anyone could make that up, so it isn't used.
 */
export function getClientAddress(request: http.IncomingMessage, behindProxy: boolean): string {
  const forwardedFor = request.headers["x-forwarded-for"];
  const addedByProxy = behindProxy
    ? String(forwardedFor ?? "")
        .split(",")
        .at(-1)!
        .trim()
    : "";
  return addedByProxy || (request.socket.remoteAddress ?? "unknown");
}
