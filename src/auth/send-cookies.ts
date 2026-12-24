import type { Context } from "hono";
import type { Auth } from "./auth.ts";
import { PASSKEY_COOKIE } from "./passkey-plugin.ts";
import { PASSKEY_TIME_LIMIT_MS } from "./passkey-setups.ts";
import { buildSessionCookie, type SessionCookieOptions } from "./session-cookie.ts";

/**
 * Signs the browser in with this answer. Whoever was signed in on it before gets signed out, so an app they had open
 * doesn't stay theirs.
 */
export async function signInBrowser(
  context: Context,
  auth: Auth,
  token: string,
  options: SessionCookieOptions,
): Promise<void> {
  await auth.logout(context.req.header("cookie"));
  context.header("set-cookie", buildSessionCookie(token, options), { append: true });
}

export function clearSessionCookie(context: Context, options: SessionCookieOptions): void {
  context.header("set-cookie", buildSessionCookie("", options), { append: true });
}

/**
 * Ties a passkey question to this browser, so nobody can answer it from another one.
 */
export function sendPasskeyCookie(context: Context, value: string, { secure }: SessionCookieOptions): void {
  const parts = [
    `${PASSKEY_COOKIE}=${value}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/api",
    `Max-Age=${PASSKEY_TIME_LIMIT_MS / 1000}`,
    ...(secure ? ["Secure"] : []),
  ];
  context.header("set-cookie", parts.join("; "), { append: true });
}
