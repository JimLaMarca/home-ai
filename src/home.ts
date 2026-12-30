import type http from "node:http";
import { getRequestListener } from "@hono/node-server";
import { RESPONSE_ALREADY_SENT } from "@hono/node-server/utils/response";
import { Hono, type Context } from "hono";
import type { AppEntry, MountedAppEntry } from "./http/app-entry.ts";
import { canOpenApp } from "./auth/access.ts";
import { createAuthRoutes } from "./auth/auth-routes.ts";
import type { Auth, Identity } from "./auth/auth.ts";
import { createPasskeyRoutes } from "./auth/passkey-routes.ts";
import type { Passkeys } from "./auth/passkeys.ts";
import type { UserStore } from "./auth/users.ts";
import { createCalendarRoutes } from "./calendars/calendar-routes.ts";
import type { PersonalCalendars } from "./calendars/personal-calendars.ts";
import {
  handleError,
  limitBodySize,
  requireAdmin,
  requireJson,
  requireSignIn,
  type HomeEnvironment,
} from "./http/api.ts";
import type { AppSignIns } from "./gateway/app-sign-ins.ts";
import { createOpenAppRoutes } from "./gateway/open-app.ts";
import { isAllowedHost } from "./http/hosts.ts";
import { sendError } from "./http/json.ts";
import { buildMessagePage } from "./http/pages.ts";
import type { Me, ServerLog, ServerStatus } from "./http/protocol.ts";
import { RequestError } from "./http/request-error.ts";
import { buildSecurityHeaders } from "./http/security-headers.ts";
import { readWebFile } from "./http/web-files.ts";
import type { LoginService } from "./oidc/login-service.ts";
import { createLinkRoutes } from "./people/link-routes.ts";
import type { InviteLink, LinkStore, PasswordResetLink } from "./people/one-time-links.ts";
import { createPeopleRoutes } from "./people/people-routes.ts";
import { removePerson } from "./people/remove-person.ts";

export type HomeOptions = {
  auth: Auth;
  users: UserStore;
  passkeys: Passkeys;
  /**
   * false when only passkeys may sign people in
   */
  passwordsAllowed: boolean;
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
   * The routes of each mounted app that's running, by its ID.
   */
  appRoutes: Map<string, Hono<HomeEnvironment>>;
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
  /**
   * reads the log of an app by its name, or gives null if there's no such app
   */
  readServerLog: (name: string) => Promise<ServerLog | null>;
  /**
   * the port in the address people use
   */
  port: number;
  allowedHosts: Set<string>;
  /**
   * the name people use, like "mac.local"
   */
  publicHost: string;
  /**
   * true when people use HTTPS, so cookies are marked Secure
   */
  secure: boolean;
  /**
   * carries logins to apps with names of their own
   */
  appSignIns: AppSignIns;
  /**
   * true when our own proxy is in front, so it knows each device's address
   */
  behindProxy: boolean;
  /**
   * The certificate that devices install to trust this server; null when there's none
   */
  caCertificate: Buffer | null;
  /**
   * the built home page, dist/home
   */
  webFolder: string;
};

/**
 * Everything home answers under /api. Each feature has its own file with its routes. An app that runs inside the
 * server has its own under /<app>/api.
 */
function createHomeApi(options: HomeOptions) {
  const { users, calendars, apps, unavailableApps, readServerStatus, readServerLog } = options;
  const appOrigins = apps.filter((app) => app.kind === "external").map((app) => new URL(app.href).origin);

  const buildMe = (requester: Identity): Me => ({
    user: requester.user,
    admin: requester.admin,
    apps: apps
      .filter((app) => canOpenApp(requester, app.id))
      .map(({ id, name, description, href }) => ({ id, name, description, href, available: !unavailableApps.has(id) })),
  });

  return (
    new Hono<HomeEnvironment>()
      // Open to everyone. Invites and password resets check the link instead.
      .route("/", createAuthRoutes({ ...options, appOrigins }))
      .route("/", createPasskeyRoutes(options))
      .route("/", createLinkRoutes(options))
      // Everything from here on needs an account.
      .use(requireSignIn)
      .get("/me", (context) => context.json(buildMe(context.var.requester)))
      .get("/server-status", requireAdmin("Only admins can see how the server is doing."), async (context) =>
        context.json(await readServerStatus()),
      )
      .get("/server-logs/:name", requireAdmin("Only admins can see the logs."), async (context) => {
        const log = await readServerLog(context.req.param("name"));
        if (!log) throw new RequestError("There's no log for that app.", 404);
        return context.json(log);
      })
      .route("/my-calendar", createCalendarRoutes(calendars))
      .route("/", createPeopleRoutes({ ...options, removePerson: (name) => removePerson(users, calendars, name) }))
  );
}

export type HomeApi = ReturnType<typeof createHomeApi>;

/**
 * Makes the main port's request handler: home's API and pages, the apps inside it, and signing in to other apps.
 */
export function createHomeHandler(options: HomeOptions): http.RequestListener {
  const { auth, apps, loginService, port, allowedHosts, publicHost, secure, caCertificate, webFolder } = options;

  const home = new Hono<HomeEnvironment>().onError(handleError);

  // Apps' servers call some of these, so there's no home login to check. It does its own checks.
  home.all("/oidc/*", async (context) => {
    if (!loginService) return context.notFound();
    await loginService.handleRequest(context.env.incoming, context.env.outgoing, new URL(context.req.url));
    return RESPONSE_ALREADY_SENT;
  });

  // The CA certificate is public on purpose: devices download it here to trust this server.
  home.get("/ca.crt", async (context, next) => {
    if (!caCertificate) return next();
    return context.body(new Uint8Array(caCertificate), 200, {
      "content-type": "application/x-x509-ca-cert",
      "content-disposition": 'attachment; filename="home-ai-ca.crt"',
    });
  });

  home.use(requireJson, limitBodySize, async (context, next) => {
    context.set("requester", await auth.identify(context.req.header("cookie")));
    context.header("cache-control", "no-store");
    await next();
  });
  home.route("/api", createHomeApi(options));
  home.all("/api/*", () => {
    throw new RequestError("Not found", 404);
  });

  for (const app of apps) if (app.kind === "mounted") mountApp(home, app, options);

  home.route("/", createOpenAppRoutes(apps, options.appSignIns));

  home.get("/admin", async (context, next) => {
    const { required, user, admin } = context.var.requester;
    if (user && admin) return next();
    return context.redirect(required && !user ? "/login?next=%2Fadmin" : "/");
  });
  home.get("*", (context) => readWebFile(webFolder, context.req.path));
  home.all("*", () => {
    throw new RequestError("Method not allowed", 405);
  });

  const securityHeaders = Object.entries(buildSecurityHeaders(secure ? publicHost : null));
  const answer = getRequestListener(home.fetch, {
    errorHandler: () => new Response("Bad request", { status: 400 }), // an address that can't be read
  });
  return (request, response) => {
    // Set here, so the answers from the sign-in library have them too.
    for (const [name, value] of securityHeaders) response.setHeader(name, value);
    // Only known addresses, which stops "DNS rebinding" (see http/hosts.ts).
    if (!isAllowedHost(request.headers.host, allowedHosts, port, secure))
      return sendError(response, 403, "Forbidden host");
    void answer(request, response);
  };
}

/**
 * Puts an app's routes under its address, after a check that this person may open it. API calls get a 401 or 403;
 * pages get the login page or an explanation.
 */
function mountApp(home: Hono<HomeEnvironment>, app: MountedAppEntry, options: HomeOptions): void {
  const address = app.href.slice(0, -1); // "/ai/" -> "/ai"
  const isApiCall = (context: Context) => context.req.path.startsWith(`${address}/api/`);

  home.get(address, (context) => context.redirect(app.href));
  home.use(`${address}/*`, async (context, next) => {
    const { requester } = context.var;
    if (canOpenApp(requester, app.id)) return next();
    const isSignedOut = requester.user === null;
    if (isApiCall(context)) {
      throw isSignedOut
        ? new RequestError("Not signed in", 401)
        : new RequestError("You don't have access to this app.", 403);
    }
    const url = new URL(context.req.url);
    if (isSignedOut) return context.redirect(`/login?next=${encodeURIComponent(url.pathname + url.search)}`);
    return context.html(
      buildMessagePage("No access", `Your account can't open ${app.name}. Ask whoever runs this server.`),
      403,
    );
  });
  const routes = options.appRoutes.get(app.id);
  if (routes) home.route(address, routes);
  home.all(`${address}/*`, (context) => {
    if (routes) throw new RequestError("Not found", 404);
    if (isApiCall(context)) throw new RequestError(`${app.name} isn't running.`, 503);
    return context.html(
      buildMessagePage(`${app.name} isn't running`, "It failed to start. The server's terminal says why."),
      503,
    );
  });
}
