// The door in front of an app that runs as its own server, like Kitchen. Every request is checked
// here, in this order:
//   1. The address is one of ours, and the app's main one (its cookies only work there).
//   2. You're signed in at home, and allowed to open this app.
//   3. Home's cookies are taken out, and so is an app login that belongs to someone else.
//   4. The headers that say who's asking are replaced with true ones.
// Then it's streamed to the app and back, so big uploads and photos don't fill up memory. Only web
// pages are held for a moment, to add a link back to the home page.

import http from "node:http";
import { createProxyServer } from "http-proxy-3";
import type { ExternalAppEntry } from "../http/app-entry.ts";
import { canOpenApp } from "../auth/access.ts";
import type { Auth } from "../auth/auth.ts";
import { buildSessionCookie, readCookie, SESSION_COOKIE } from "../auth/session-cookie.ts";
import { isAllowedHost } from "../http/hosts.ts";
import { sendError } from "../http/json.ts";
import { redirectTo, sendMessagePage } from "../http/pages.ts";
import type { AppSignIns } from "./app-sign-ins.ts";
import {
  buildClearedCookie,
  buildOwnerCookie,
  filterRequestCookies,
  filterResponseCookies,
  getOwnerId,
  OWNER_COOKIE,
} from "./cookies.ts";
import { askForWholePage, HOME_LINK, sendPageWithHomeLink } from "./home-link.ts";
import { sendChangedReply } from "./changed-reply.ts";
import { buildTripHome, ENTER_PATH, STATE_COOKIE } from "./open-app.ts";
import { isServiceWorkerRequest, sendReplacementServiceWorker } from "./offline-pages.ts";

type GatewayOptions = {
  app: ExternalAppEntry;
  auth: Auth;
  /**
   * hostnames to accept; the port has to be the one in the app's address
   */
  allowedHosts: Set<string>;
  /**
   * home's address, like "https://mac.local:4321"
   */
  homeOrigin: string;
  appSignIns: AppSignIns;
};

/**
 * How long an app may stay silent before people get told it isn't running. Importing a recipe can take a while.
 */
const APP_TIMEOUT_MS = 2 * 60_000;

/**
 * Tells a person opening a page from the page's own background requests. People get redirects and
 * readable errors; background requests get JSON, because a redirect would only confuse the app.
 */
function isPageLoad(request: http.IncomingMessage): boolean {
  if (request.method !== "GET") return false;
  const mode = request.headers["sec-fetch-mode"];
  return mode ? mode === "navigate" : (request.headers.accept ?? "").includes("text/html");
}

/**
 * Replaces the headers that say where a request came from, since a browser could send false ones.
 */
function setForwardedHeaders(request: http.IncomingMessage): void {
  for (const name of Object.keys(request.headers)) {
    if (name.startsWith("x-forwarded-") || name === "forwarded" || name === "x-real-ip") delete request.headers[name];
  }
  // No switching to another protocol, like WebSockets, which would skip these checks.
  delete request.headers.upgrade;
  request.headers.connection = "close";
  request.headers["x-forwarded-for"] = request.socket.remoteAddress ?? "";
  request.headers["x-forwarded-proto"] = "https";
  request.headers["x-forwarded-host"] = request.headers.host ?? "";
}

/**
 * Checks an address against the app's blocked ones. Apps read "%74oken" as "token", so this does
 * too. An address that can't be decoded counts as blocked.
 */
function isBlockedPath(pathname: string, blockedPaths: string[]): boolean {
  try {
    const decoded = decodeURIComponent(pathname).replace(/\/+$/, "");
    return blockedPaths.includes(decoded);
  } catch {
    return true;
  }
}

/**
 * Makes the request handler for one app's gateway.
 */
export function createGatewayHandler({
  app,
  auth,
  allowedHosts,
  homeOrigin,
  appSignIns,
}: GatewayOptions): http.RequestListener {
  const {
    upstreamUrl,
    loginCookies,
    tokenCookie,
    topBarSelector,
    topBarLink,
    changedReplies,
    blockedPaths = [],
  } = app.app;
  const { origin: appOrigin, port: publicPort } = new URL(app.href);
  const port = Number(publicPort || 443); // the one people use, which a proxy in front can change
  const homeUrl = `${homeOrigin}/`;
  // On the same name, browsers send home's cookies here too, whatever the port.
  const hasOwnName = new URL(app.href).hostname !== new URL(homeOrigin).hostname;
  const proxy = createProxyServer({ target: upstreamUrl, proxyTimeout: APP_TIMEOUT_MS });

  // Cookies to send along with the app's own reply to each request.
  const extraCookies = new WeakMap<http.IncomingMessage, string[]>();
  const topBarLinks = [HOME_LINK, ...(topBarLink ? [topBarLink] : [])].map(({ homePath, ...link }) => ({
    ...link,
    href: homeOrigin + homePath,
  }));

  /**
   * @returns the address, if it's a reply that home adds something to
   */
  function findChangedReply(request: http.IncomingMessage): URL | null {
    const url = new URL(request.url ?? "/", appOrigin);
    return request.method === "GET" && changedReplies?.paths.includes(url.pathname) ? url : null;
  }

  proxy.on("proxyRes", (appResponse, request, response) => {
    const cookies = [
      ...(extraCookies.get(request) ?? []),
      ...(loginCookies ? filterResponseCookies(appResponse.headers["set-cookie"]) : []),
    ];
    if (cookies.length > 0) appResponse.headers["set-cookie"] = cookies;
    else delete appResponse.headers["set-cookie"];

    const changedUrl = findChangedReply(request);
    if (!changedUrl && !needsHomeLink(request)) return; // the proxy sends it
    const sending = changedUrl
      ? sendChangedReply(appResponse, response, (body) => changedReplies!.change(body, changedUrl))
      : sendPageWithHomeLink(appResponse, response, topBarLinks, topBarSelector!);
    sending.catch((error: unknown) => {
      console.error(`[gateway] ${app.name}: ${String(error)}`);
      response.destroy();
    });
  });

  function needsHomeLink(request: http.IncomingMessage): boolean {
    return topBarSelector !== undefined && isPageLoad(request);
  }

  proxy.on("error", (error, request, response) => {
    if (!(response instanceof http.ServerResponse) || response.headersSent) return void response.destroy();
    console.error(`[gateway] ${app.name} didn't answer: ${error.message}`);
    if (!isPageLoad(request)) return sendError(response, 502, `${app.name} isn't running.`);
    sendMessagePage(
      response,
      502,
      `${app.name} isn't running`,
      "It may still be starting. Try again in a minute.",
      homeUrl,
    );
  });

  /**
   * Takes out what the app shouldn't get: home's cookies, and an app login that was made under a
   * different home login. That one is cleared in the browser too.
   */
  function filterLogins(request: http.IncomingMessage, sessionToken: string): void {
    // An app without accounts must not touch the owner cookie. All gateways share it, so changing it
    // here would make Kitchen think an earlier person's login there is yours.
    if (!loginCookies) {
      delete request.headers.cookie;
      delete request.headers.authorization;
      return;
    }
    const ownerId = getOwnerId(sessionToken);
    const isSameLogin = readCookie(request.headers.cookie, OWNER_COOKIE) === ownerId;
    if (!isSameLogin) extraCookies.set(request, [buildOwnerCookie(ownerId), ...loginCookies.map(buildClearedCookie)]);

    const cookies = filterRequestCookies(
      request.headers.cookie,
      isSameLogin ? [] : loginCookies.map((cookie) => cookie.name),
    );
    if (cookies) request.headers.cookie = cookies;
    else delete request.headers.cookie;

    // An old tab can still hold someone else's token, so the header has to match the cookie.
    const token = tokenCookie && readCookie(cookies, tokenCookie);
    if (!token || request.headers.authorization !== `Bearer ${token}`) delete request.headers.authorization;
  }

  /**
   * Trades a one-time code from home for the login, then goes on to the page they wanted.
   */
  async function letIn(request: http.IncomingMessage, response: http.ServerResponse, code: string): Promise<void> {
    const signIn = appSignIns.use(code, app.id, readCookie(request.headers.cookie, STATE_COOKIE));
    if (signIn) {
      response.setHeader("set-cookie", buildSessionCookie(signIn.sessionToken, { secure: true }));
      const wanted = new URL(signIn.path, appOrigin);
      return redirectTo(response, wanted.origin === appOrigin ? wanted.href : `${appOrigin}/`);
    }
    // Going back in the browser ends up here with a used code.
    if ((await auth.identify(request.headers.cookie)).user) return redirectTo(response, `${appOrigin}/`);
    sendMessagePage(response, 400, "That didn't work", `Open ${app.name} again from the home page.`, homeUrl);
  }

  async function handleRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    if (!isAllowedHost(request.headers.host, allowedHosts, port, true))
      return sendError(response, 403, "Forbidden host");
    const url = new URL(request.url ?? "/", appOrigin);
    const appUrl = appOrigin + url.pathname + url.search;
    if (`https://${request.headers.host}`.toLowerCase() !== appOrigin) return redirectTo(response, appUrl);

    // Before the login check, so it also cleans up in a browser that's already signed out.
    if (isServiceWorkerRequest(request)) return sendReplacementServiceWorker(response);

    if (hasOwnName && request.method === "GET" && url.pathname === ENTER_PATH)
      return letIn(request, response, url.searchParams.get("code") ?? "");

    const requester = await auth.identify(request.headers.cookie);
    const sessionToken = readCookie(request.headers.cookie, SESSION_COOKIE);
    if (!requester.user || !sessionToken) {
      if (!isPageLoad(request)) return sendError(response, 401, "Not signed in");
      if (!hasOwnName) return redirectTo(response, `${homeOrigin}/login?next=${encodeURIComponent(appUrl)}`);
      const { location, cookie } = buildTripHome(homeOrigin, app.id, request.headers.cookie, url.pathname + url.search);
      response.setHeader("set-cookie", cookie);
      return redirectTo(response, location);
    }
    if (!canOpenApp(requester, app.id)) {
      if (!isPageLoad(request)) return sendError(response, 403, "You don't have access to this app.");
      return sendMessagePage(
        response,
        403,
        "No access",
        `Your account can't open ${app.name}. Ask whoever runs this server.`,
        homeUrl,
      );
    }

    if (isBlockedPath(url.pathname, blockedPaths)) return sendError(response, 403, "Sign in on the home page instead.");

    filterLogins(request, sessionToken);
    setForwardedHeaders(request);
    const isChanged = findChangedReply(request) !== null || needsHomeLink(request);
    if (isChanged) askForWholePage(request);
    proxy.web(request, response, { selfHandleResponse: isChanged });
  }

  return (request, response) => {
    handleRequest(request, response).catch((error: unknown) => {
      console.error(`[gateway] ${app.name}: ${String(error)}`);
      if (response.headersSent) response.destroy();
      else sendError(response, 500, "Something went wrong");
    });
  };
}
