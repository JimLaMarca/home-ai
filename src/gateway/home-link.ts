import type http from "node:http";
import type { TopBarLink } from "../http/external-app.ts";

type PageLink = { title: string; href: string; icon: string };

export const HOME_LINK: TopBarLink = { title: "Home", homePath: "/", icon: "M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z" };

/**
 * Runs in the app's page and puts links to home, as icons, at the start of the app's top bar. The app draws
 * that bar itself, sometimes more than once, so this keeps watching for it.
 */
function addTopBarLinks(links: PageLink[], barSelector: string): void {
  const linkClass = "home-ai-link";
  const style = document.createElement("style");
  style.textContent = `
    .${linkClass} { display: inline-flex; align-items: center; justify-content: center; flex: none;
      width: 48px; height: 48px; border-radius: 50%; color: inherit; }
    .${linkClass} + .${linkClass} { margin-left: -8px; }
    @media (max-width: 480px) { .${linkClass} { width: 36px; } }
    .${linkClass}:hover, .${linkClass}:focus-visible { background: rgba(255, 255, 255, 0.15); }`;
  document.head.append(style);

  const showLinks = () => {
    const bar = document.querySelector(barSelector);
    if (!bar || document.querySelector(`.${linkClass}`)) return;
    const elements = links.map(({ title, href, icon }) => {
      const link = document.createElement("a");
      link.className = linkClass;
      link.href = href;
      link.title = title;
      link.setAttribute("aria-label", title);
      link.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="${icon}"/></svg>`;
      return link;
    });
    bar.prepend(...elements);
  };
  new MutationObserver(showLinks).observe(document.documentElement, { childList: true, subtree: true });
  showLinks();
}

/**
 * Adds the links' script to a page.
 *
 * @param barSelector finds the app's top bar, like ".v-toolbar__content"
 */
export function insertTopBarLinks(html: string, links: PageLink[], barSelector: string): string {
  const values = [links, barSelector].map((value) => JSON.stringify(value).replaceAll("<", "\\u003c")).join(", ");
  const end = html.lastIndexOf("</body>");
  if (end === -1) return html;
  return `${html.slice(0, end)}<script>(${addTopBarLinks.toString()})(${values});</script>${html.slice(end)}`;
}

/**
 * Asks the app for a plain, complete page: one that isn't compressed, and never "use the copy you
 * have", since that copy may not have the link.
 */
export function askForWholePage(request: http.IncomingMessage): void {
  for (const name of ["accept-encoding", "if-none-match", "if-modified-since", "if-range", "range"])
    delete request.headers[name];
}

/**
 * Sends the app's reply to a page load, with the home link added if it's a web page. Anything else,
 * like a photo opened in its own tab, goes through as it is.
 */
export async function sendPageWithHomeLink(
  appResponse: http.IncomingMessage,
  response: http.ServerResponse,
  links: PageLink[],
  barSelector: string,
): Promise<void> {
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
  const page = Buffer.from(insertTopBarLinks(Buffer.concat(chunks).toString("utf8"), links, barSelector));
  // These describe the page before the link was added.
  for (const name of ["etag", "last-modified", "accept-ranges"]) delete headers[name];
  response.writeHead(appResponse.statusCode ?? 502, { ...headers, "content-length": page.length });
  response.end(page);
}
