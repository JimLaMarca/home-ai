import type http from "node:http";

/**
 * Makes a small plain page with a link home, for problems a person sees in the browser.
 *
 * @param title and message are our own fixed text, never something from the request
 * @param homeUrl where the link goes
 */
export function buildMessagePage(title: string, message: string, homeUrl = "/"): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>body{background:#0d1117;color:#d6dbe1;font:16px system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;text-align:center}a{color:#7ee787}</style>
<main><h1>${title}</h1><p>${message}</p><p><a href="${homeUrl}">Go to the home page</a></p></main>
</html>
`;
}

/**
 * Sends that page as the reply. See buildMessagePage.
 */
export function sendMessagePage(
  response: http.ServerResponse,
  status: number,
  title: string,
  message: string,
  homeUrl = "/",
): void {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  response.end(buildMessagePage(title, message, homeUrl));
}

export function redirectTo(response: http.ServerResponse, location: string): void {
  response.writeHead(302, { location, "cache-control": "no-store" });
  response.end();
}
