import http from "node:http";

/**
 * Runs in the app's page and puts a house icon, linked to the home page, at the start of the app's top bar.
 * The app draws that bar itself, sometimes more than once, so this keeps watching for it.
 */
function addHomeLink(homeUrl: string, barSelector: string): void {
  const linkId = "home-ai-link";
  const style = document.createElement("style");
  style.textContent = `
    #${linkId} { display: inline-flex; align-items: center; justify-content: center; flex: none;
      width: 48px; height: 48px; border-radius: 50%; color: inherit; }
    #${linkId}:hover, #${linkId}:focus-visible { background: rgba(255, 255, 255, 0.15); }`;
  document.head.append(style);

  const showLink = () => {
    const bar = document.querySelector(barSelector);
    if (!bar || document.getElementById(linkId)) return;
    const link = document.createElement("a");
    link.id = linkId;
    link.href = homeUrl;
    link.title = "Back to the home page";
    link.setAttribute("aria-label", "Home");
    link.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/></svg>';
    bar.prepend(link);
  };
  new MutationObserver(showLink).observe(document.documentElement, { childList: true, subtree: true });
  showLink();
}

/**
 * Adds the home link's script to a page.
 *
 * @param barSelector finds the app's top bar, like ".v-toolbar__content"
 */
export function insertHomeLink(html: string, homeUrl: string, barSelector: string): string {
  const values = [homeUrl, barSelector].map((value) => JSON.stringify(value).replaceAll("<", "\\u003c")).join(", ");
  const end = html.lastIndexOf("</body>");
  if (end === -1) return html;
  return `${html.slice(0, end)}<script>(${addHomeLink.toString()})(${values});</script>${html.slice(end)}`;
}

/**
 * Asks the app for a plain, complete page: one that isn't compressed, and never "use the copy you
 * have", since that copy may not have the link.
 */
export function askForWholePage(request: http.IncomingMessage): void {
  for (const name of ["accept-encoding", "if-none-match", "if-modified-since", "if-range", "range"]) delete request.headers[name];
}

/**
 * Sends the app's reply to a page load, with the home link added if it's a web page. Anything else,
 * like a photo opened in its own tab, goes through as it is.
 */
export async function sendPageWithHomeLink(appResponse: http.IncomingMessage, response: http.ServerResponse, homeUrl: string, barSelector: string): Promise<void> {
  const headers = { ...appResponse.headers };
  delete headers.connection;
  delete headers["transfer-encoding"];
  const isWebPage = (headers["content-type"] ?? "").includes("text/html") && !headers["content-encoding"];
  if (!isWebPage) {
    response.writeHead(appResponse.statusCode ?? 502, headers);
    appResponse.pipe(response);
    return;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of appResponse) chunks.push(chunk as Buffer);
  const page = Buffer.from(insertHomeLink(Buffer.concat(chunks).toString("utf8"), homeUrl, barSelector));
  // These describe the page before the link was added.
  for (const name of ["etag", "last-modified", "accept-ranges"]) delete headers[name];
  response.writeHead(appResponse.statusCode ?? 502, { ...headers, "content-length": page.length });
  response.end(page);
}
