import type http from "node:http";

/**
 * Some apps, like Mealie, install a script (a "service worker") that keeps copies of their pages in
 * the browser. Those copies would still open after you sign out at home. This one replaces it: it
 * deletes the copies and keeps none, so every page comes through the gateway.
 */
const REPLACEMENT_SCRIPT = `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  const deleteCopies = async () => {
    for (const name of await caches.keys()) await caches.delete(name);
  };
  event.waitUntil(deleteCopies());
});
`;

/**
 * Browsers mark the request for such a script with this header.
 */
export function isServiceWorkerRequest(request: http.IncomingMessage): boolean {
  return request.headers["service-worker"] === "script";
}

export function sendReplacementServiceWorker(response: http.ServerResponse): void {
  response.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
  response.end(REPLACEMENT_SCRIPT);
}
