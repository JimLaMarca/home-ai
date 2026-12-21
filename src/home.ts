// Every request to the main port comes through here: home's own routes first, then the apps.
//
//   GET  /api/auth                who's signed in, and is login required
//   POST /api/login               {username, password} -> sets the session cookie
//   POST /api/logout              ends this browser's session
//   POST /api/logout-everywhere   ends all of this user's sessions, on every device
//   GET  /ca.crt                  the local certificate authority, so devices can trust HTTPS
//   anything else                 the AI app
//
// Security:
//   - HTTPS (see scripts/make-cert.ts) encrypts everything between the browser and this server,
//     so passwords and session cookies can't be read off the Wi-Fi.
//   - It only answers to known addresses (see ./http/hosts.ts), which stops "DNS rebinding".
//   - POSTs must be JSON. Browsers won't send a cross-site JSON POST (or any DELETE) without
//     asking first, and this server never says yes, so other sites can't act as you.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type http from "node:http";
import { buildClearedSessionCookie, buildSessionCookie, type Auth, type Identity } from "./auth/auth.ts";
import { SESSION_TTL_MS } from "./auth/sessions.ts";
import type { UserStore } from "./auth/users.ts";
import { isAllowedHost } from "./http/hosts.ts";
import { asString, readJsonBody, sendError, sendJson } from "./http/json.ts";
import type { MountedApp } from "./http/mounted-app.ts";
import type { AuthStatus } from "./http/protocol.ts";

export type HomeOptions = {
  auth: Auth;
  users: UserStore;
  aiApp: MountedApp;
  port: number;
  allowedHosts: Set<string>;
  /**
   * true when the server speaks HTTPS, so cookies are marked Secure
   */
  secure: boolean;
  caFile: string;
};

function buildAuthStatus(requester: Identity): AuthStatus {
  const authenticated = !requester.required || requester.user !== null;
  return { required: requester.required, authenticated, user: requester.user, admin: requester.admin };
}

/**
 * Makes the main port's request handler.
 */
export function createHomeHandler({ auth, users, aiApp, port, allowedHosts, secure, caFile }: HomeOptions): http.RequestListener {
  async function handleLogin(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const body = await readJsonBody(request);
    const username = asString(body.username);
    const ip = request.socket.remoteAddress ?? "unknown";
    const result = await auth.login(ip, username, asString(body.password));
    if (!result.ok) {
      console.warn(`[auth] failed sign-in for "${username.slice(0, 40)}" from ${ip} (${result.status})`);
      if (result.retryAfterSec) response.setHeader("retry-after", String(result.retryAfterSec));
      return sendError(response, result.status, result.error);
    }
    console.log(`[auth] ${result.user} signed in from ${ip}`);
    response.setHeader("set-cookie", buildSessionCookie(result.token, secure, SESSION_TTL_MS / 1000));
    const user = await users.get(result.user);
    sendJson(response, 200, { required: true, authenticated: true, user: result.user, admin: user?.admin ?? false } satisfies AuthStatus);
  }

  /**
   * Routes one request. See the route list at the top of this file.
   */
  async function handleRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    if (!isAllowedHost(request.headers.host, allowedHosts, port)) return sendError(response, 403, "Forbidden host");

    const url = new URL(request.url ?? "/", `${secure ? "https" : "http"}://${request.headers.host}`);
    const route = `${request.method} ${url.pathname}`;

    if (request.method === "POST" && !request.headers["content-type"]?.startsWith("application/json")) {
      return sendError(response, 415, "POST bodies must be application/json");
    }

    // The CA certificate is public on purpose: devices download it here to trust this server.
    if (route === "GET /ca.crt" && existsSync(caFile)) {
      response.writeHead(200, { "content-type": "application/x-x509-ca-cert", "content-disposition": 'attachment; filename="home-ai-ca.crt"' });
      return void response.end(await readFile(caFile));
    }

    // Login routes, open to everyone.
    const cookies = request.headers.cookie;
    if (route === "GET /api/auth") return sendJson(response, 200, buildAuthStatus(await auth.identify(cookies)));
    if (route === "POST /api/login") return handleLogin(request, response);
    if (route === "POST /api/logout") {
      auth.logout(cookies);
      response.setHeader("set-cookie", buildClearedSessionCookie(secure));
      return sendJson(response, 200, { required: await auth.required(), authenticated: false, user: null, admin: false } satisfies AuthStatus);
    }

    // Everything else under /api needs a signed-in user (when login is required).
    const requester = await auth.identify(cookies);
    if (url.pathname.startsWith("/api/") && requester.required && !requester.user) return sendError(response, 401, "Not signed in");

    if (route === "POST /api/logout-everywhere") {
      if (requester.user) {
        await auth.logoutEverywhere(requester.user);
        console.log(`[auth] ${requester.user} signed out everywhere`);
      }
      response.setHeader("set-cookie", buildClearedSessionCookie(secure));
      return sendJson(response, 200, { required: requester.required, authenticated: false, user: null, admin: false } satisfies AuthStatus);
    }
    return aiApp.handleRequest({ request, response, path: url.pathname, requester });
  }

  // Any unexpected error becomes a 500 instead of crashing the server.
  return (request, response) => {
    handleRequest(request, response).catch((error: unknown) => {
      if (response.headersSent) return void response.end();
      sendError(response, 500, error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    });
  };
}
