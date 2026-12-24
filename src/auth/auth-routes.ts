import { type Context, Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import { getClientAddress } from "../http/client-address.ts";
import { type HomeEnvironment, readBody, requireSignIn } from "../http/api.ts";
import { getSafeNextUrl } from "../http/next-url.ts";
import type { AuthStatus, LoginTarget } from "../http/protocol.ts";
import { RequestError } from "../http/request-error.ts";
import type { Auth, Identity } from "./auth.ts";
import { clearSessionCookie, signInBrowser } from "./send-cookies.ts";
import { SESSION_COOKIE, type SessionCookieOptions } from "./session-cookie.ts";

export type AuthRoutesOptions = SessionCookieOptions & {
  auth: Auth;
  /**
   * the exact origins of apps on other ports, which the login page may go back to
   */
  appOrigins: string[];
  behindProxy: boolean;
  /**
   * false when only passkeys may sign people in
   */
  passwordsAllowed: boolean;
};

/**
 * Stops anything with a password in it, when only passkeys may sign people in.
 */
export function requirePasswordsAllowed(passwordsAllowed: boolean): MiddlewareHandler {
  return async (_context, next) => {
    if (!passwordsAllowed) throw new RequestError("Passwords don't work here. Sign in with a passkey.", 403);
    await next();
  };
}

const loginSchema = z.object({ username: z.string(), password: z.string() });

/**
 * Signing in and out. These are open to everyone, except signing out everywhere.
 */
export function createAuthRoutes(options: AuthRoutesOptions) {
  const { auth, appOrigins, behindProxy, passwordsAllowed } = options;
  const sendSignedOut = (context: Context, required: boolean) => {
    clearSessionCookie(context, options);
    return { required, authenticated: false, user: null, admin: false } satisfies AuthStatus;
  };

  return new Hono<HomeEnvironment>()
    .get("/auth", (context) => context.json(buildAuthStatus(context.var.requester)))
    .get("/login-target", (context) => {
      const next = context.req.query("next") ?? null;
      const url = getSafeNextUrl(next, new URL(context.req.url).origin, appOrigins);
      return context.json({ url } satisfies LoginTarget);
    })
    .post("/login", requirePasswordsAllowed(passwordsAllowed), readBody(loginSchema), async (context) => {
      const { username, password } = context.req.valid("json");
      const address = getClientAddress(context.env.incoming, behindProxy);
      const result = await auth.login(address, username, password);
      if (!result.ok) {
        console.warn(
          `[auth] failed sign-in for ${JSON.stringify(username.slice(0, 40))} from ${address} (${result.status})`,
        );
        if (result.retryAfterSec) context.header("retry-after", String(result.retryAfterSec));
        throw new RequestError(result.error, result.status);
      }
      console.log(`[auth] ${result.user} signed in from ${address}`);
      await signInBrowser(context, auth, result.token, options);
      return context.json(buildAuthStatus(await auth.identify(`${SESSION_COOKIE}=${result.token}`)));
    })
    .post("/logout", async (context) => {
      await auth.logout(context.req.header("cookie"));
      return context.json(sendSignedOut(context, await auth.required()));
    })
    .post("/logout-everywhere", requireSignIn, async (context) => {
      const { user, required } = context.var.requester;
      if (user) {
        await auth.logoutEverywhere(user);
        console.log(`[auth] ${user} signed out everywhere`);
      }
      return context.json(sendSignedOut(context, required));
    });
}

function buildAuthStatus({ required, user, admin }: Identity): AuthStatus {
  return { required, authenticated: !required || user !== null, user, admin };
}
