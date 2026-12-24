// Every request to the main port comes through here: home's own routes first, then the apps.
//
//   GET  /api/auth                who's signed in, and is login required
//   POST /api/login               {username, password} -> sets the session cookie
//   POST /api/logout              ends this browser's session
//   POST /api/logout-everywhere   ends all of this user's sessions, on every device
//   GET  /ca.crt                  the local certificate authority, so devices can trust HTTPS
//   GET  /api/me                  you, and the apps you can open                (login required)
//   GET  /api/server-status       how this computer is doing                    (admins only)
//   /api/my-calendar              the calendar you added for yourself (src/calendars)
//   /api/people, /api/invites, /api/password-resets   the admin page, and the links it makes (src/people)
//   GET  /api/login-target?next=  where to go after signing in, checked so it's never another site
//   /<app>/...                    a mounted app like /ai/, if you're allowed to open it
//   /oidc/...                     signs people in to other apps with their home login (src/oidc)
//   GET  /admin                   the admin page; everyone else goes to the home page
//   GET  anything else            the home page and login page, from dist/home
//
// Security:
//   - HTTPS (see scripts/make-cert.ts) encrypts everything between the browser and this server,
//     so passwords and session cookies can't be read off the Wi-Fi.
//   - It only answers to known addresses (see ./http/hosts.ts), which stops "DNS rebinding".
//   - POSTs must be JSON. Browsers won't send a cross-site JSON POST (or any DELETE) without
//     asking first, and this server never says yes, so other sites can't act as you. The one
//     exception is POST /oidc/token, which needs an app's secret instead.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type http from "node:http";
import type { Auth, Identity } from "./auth/auth.ts";
import { buildClearedSessionCookie, buildSessionCookie } from "./auth/session-cookie.ts";
import type { UserStore } from "./auth/users.ts";
import { canOpenApp } from "./auth/access.ts";
import type { AppEntry } from "./apps.ts";
import { handleCalendarRequest } from "./calendars/calendar-routes.ts";
import type { PersonalCalendars } from "./calendars/personal-calendars.ts";
import { isAllowedHost } from "./http/hosts.ts";
import { asString, readJsonBody, sendError, sendJson } from "./http/json.ts";
import { getSafeNextUrl } from "./http/next-url.ts";
import { redirectTo, sendMessagePage } from "./http/pages.ts";
import type { AuthStatus, LoginTarget, Me, ServerStatus } from "./http/protocol.ts";
import { serveWebApp } from "./http/static-files.ts";
import { isTokenRequest, type LoginService } from "./oidc/login-service.ts";
import type { InviteLink, LinkStore, PasswordResetLink } from "./people/one-time-links.ts";
import { createPeopleRoutes } from "./people/people-routes.ts";

export type HomeOptions = {
  auth: Auth;
  users: UserStore;
  calendars: PersonalCalendars;
  invites: LinkStore<InviteLink>;
  passwordResets: LinkStore<PasswordResetLink>;
  /**
   * where invite and password reset links point, like "https://mac.local:4321"; null uses the
   * address the admin is on
   */
  linkOrigin: string | null;
  apps: AppEntry[];
  /**
   * IDs of apps that failed to start. Their tiles say so, and the rest of home keeps working.
   */
  unavailableApps: Set<string>;
  /**
   * null when no app uses the home login
   */
  loginService: LoginService | null;
  /**
   * checks how this computer is doing
   */
  readServerStatus: () => Promise<ServerStatus>;
  port: number;
  allowedHosts: Set<string>;
  /**
   * true when the server speaks HTTPS, so cookies are marked Secure
   */
  secure: boolean;
  caFile: string;
  /**
   * the built home page, dist/home
   */
  webFolder: string;
};

function buildAuthStatus(requester: Identity): AuthStatus {
  const authenticated = !requester.required || requester.user !== null;
  return { required: requester.required, authenticated, user: requester.user, admin: requester.admin };
}

/**
 * Makes the main port's request handler.
 */
export function createHomeHandler(options: HomeOptions): http.RequestListener {
  const {
    auth,
    users,
    calendars,
    invites,
    passwordResets,
    linkOrigin,
    apps,
    unavailableApps,
    loginService,
    readServerStatus,
    port,
    allowedHosts,
    secure,
    caFile,
    webFolder,
  } = options;
  const appOrigins = apps.filter((app) => app.kind === "external").map((app) => new URL(app.href).origin);

  const peopleRoutes = createPeopleRoutes({
    auth,
    users,
    calendars,
    invites,
    passwordResets,
    linkOrigin,
    apps,
    secure,
  });

  function buildMe(requester: Identity): Me {
    const tiles = apps
      .filter((app) => canOpenApp(requester, app.access))
      .map(({ id, name, description, href }) => ({ id, name, description, href, available: !unavailableApps.has(id) }));
    return { user: requester.user, admin: requester.admin, apps: tiles };
  }

  /**
   * Hands a request to a mounted app, after checking this person may open it. API calls get a 401
   * or 403; pages get the login page or an explanation.
   */
  async function handleMountedApp(
    app: AppEntry & { kind: "mounted" },
    url: URL,
    requester: Identity,
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<void> {
    const appPath = url.pathname.slice(app.href.length - 1); // "/ai/api/status" -> "/api/status"
    const isApiCall = appPath.startsWith("/api/");
    if (!canOpenApp(requester, app.access)) {
      const isSignedOut = requester.user === null;
      if (isApiCall)
        return isSignedOut
          ? sendError(response, 401, "Not signed in")
          : sendError(response, 403, "You don't have access to this app.");
      if (isSignedOut) return redirectTo(response, `/login?next=${encodeURIComponent(url.pathname + url.search)}`);
      return sendMessagePage(
        response,
        403,
        "No access",
        `Your account can't open ${app.name}. Ask whoever runs this server.`,
      );
    }
    if (unavailableApps.has(app.id)) {
      if (isApiCall) return sendError(response, 503, `${app.name} isn't running.`);
      return sendMessagePage(
        response,
        503,
        `${app.name} isn't running`,
        "It failed to start. The server's terminal says why.",
      );
    }
    return app.app.handleRequest({ request, response, path: appPath, requester });
  }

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
    response.setHeader("set-cookie", buildSessionCookie(result.token, secure));
    const user = await users.get(result.user);
    sendJson(response, 200, {
      required: true,
      authenticated: true,
      user: result.user,
      admin: user?.admin ?? false,
    } satisfies AuthStatus);
  }

  /**
   * Routes one request. See the route list at the top of this file.
   */
  async function handleRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    if (!isAllowedHost(request.headers.host, allowedHosts, port)) return sendError(response, 403, "Forbidden host");

    const url = new URL(request.url ?? "/", `${secure ? "https" : "http"}://${request.headers.host}`);
    const route = `${request.method} ${url.pathname}`;

    if (
      request.method === "POST" &&
      !isTokenRequest(route) &&
      !request.headers["content-type"]?.startsWith("application/json")
    ) {
      return sendError(response, 415, "POST bodies must be application/json");
    }

    // The CA certificate is public on purpose: devices download it here to trust this server.
    if (route === "GET /ca.crt" && existsSync(caFile)) {
      response.writeHead(200, {
        "content-type": "application/x-x509-ca-cert",
        "content-disposition": 'attachment; filename="home-ai-ca.crt"',
      });
      return void response.end(await readFile(caFile));
    }

    // Apps' servers call some of these, so there's no home login to check. It does its own checks.
    if (loginService && url.pathname.startsWith("/oidc/")) return loginService.handleRequest(request, response, url);

    // Login routes, open to everyone.
    const cookies = request.headers.cookie;
    if (route === "GET /api/auth") return sendJson(response, 200, buildAuthStatus(await auth.identify(cookies)));
    if (route === "GET /api/login-target") {
      return sendJson(response, 200, {
        url: getSafeNextUrl(url.searchParams.get("next"), url.origin, appOrigins),
      } satisfies LoginTarget);
    }
    if (route === "POST /api/login") return handleLogin(request, response);
    if (route === "POST /api/logout") {
      await auth.logout(cookies);
      response.setHeader("set-cookie", buildClearedSessionCookie(secure));
      return sendJson(response, 200, {
        required: await auth.required(),
        authenticated: false,
        user: null,
        admin: false,
      } satisfies AuthStatus);
    }

    if (await peopleRoutes.handlePublicRequest(request, response, route)) return;

    // Everything else under /api needs a signed-in user (when login is required).
    const requester = await auth.identify(cookies);
    if (url.pathname.startsWith("/api/") && requester.required && !requester.user)
      return sendError(response, 401, "Not signed in");

    if (route === "POST /api/logout-everywhere") {
      if (requester.user) {
        await auth.logoutEverywhere(requester.user);
        console.log(`[auth] ${requester.user} signed out everywhere`);
      }
      response.setHeader("set-cookie", buildClearedSessionCookie(secure));
      return sendJson(response, 200, {
        required: requester.required,
        authenticated: false,
        user: null,
        admin: false,
      } satisfies AuthStatus);
    }
    if (route === "GET /api/me") return sendJson(response, 200, buildMe(requester));
    if (route === "GET /api/server-status") {
      if (!requester.admin) return sendError(response, 403, "Only admins can see how the server is doing.");
      return sendJson(response, 200, await readServerStatus());
    }
    if (await handleCalendarRequest(calendars, request, response, route, requester.user)) return;
    if (await peopleRoutes.handleAdminRequest(request, response, url, requester)) return;
    if (url.pathname.startsWith("/api/")) return sendError(response, 404, "Not found");

    for (const app of apps) {
      if (app.kind !== "mounted") continue;
      if (url.pathname === app.href.slice(0, -1)) return redirectTo(response, app.href); // "/ai" -> "/ai/"
      if (url.pathname.startsWith(app.href)) return handleMountedApp(app, url, requester, request, response);
    }
    if (route === "GET /admin" && !(requester.user && requester.admin)) {
      return redirectTo(response, requester.required && !requester.user ? "/login?next=%2Fadmin" : "/");
    }
    if (request.method === "GET") return serveWebApp(webFolder, url.pathname, response);
    sendError(response, 405, "Method not allowed");
  }

  // Any unexpected error becomes a 500 instead of crashing the server.
  return (request, response) => {
    handleRequest(request, response).catch((error: unknown) => {
      if (response.headersSent) return void response.end();
      sendError(response, 500, error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    });
  };
}
