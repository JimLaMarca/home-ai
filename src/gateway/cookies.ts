import { createHash } from "node:crypto";
import { SESSION_COOKIE } from "../auth/session-cookie.ts";

/**
 * Remembers which home login the app's own login belongs to.
 */
export const OWNER_COOKIE = "home_ai_gateway_owner";

/**
 * Checks for home's own cookies: the login, the gateway's, and the ones src/oidc uses. An app must
 * never see them or set them. Browsers share cookies between ports, so they do arrive here.
 */
function isHomeCookie(name: string): boolean {
  return (
    name === SESSION_COOKIE ||
    name.startsWith("home_ai_") ||
    name.startsWith("__Host-home_ai_") ||
    name.startsWith("_session") ||
    name.startsWith("_interaction")
  );
}

function getCookieName(cookie: string): string {
  return cookie.split("=", 1)[0]!.trim();
}

/**
 * Takes home's cookies, and any others you name, out of a request's Cookie header.
 *
 * @param header the browser's Cookie header
 * @param alsoRemove names of more cookies to leave out
 * @returns the header to pass on, or undefined if nothing is left
 */
export function filterRequestCookies(header: string | undefined, alsoRemove: string[] = []): string | undefined {
  const kept = (header ?? "")
    .split(";")
    .map((cookie) => cookie.trim())
    .filter((cookie) => cookie && !isHomeCookie(getCookieName(cookie)) && !alsoRemove.includes(getCookieName(cookie)));
  return kept.join("; ") || undefined;
}

/**
 * Drops any Set-Cookie from an app that would overwrite one of home's cookies.
 */
export function filterResponseCookies(setCookies: string[] = []): string[] {
  return setCookies.filter((cookie) => !isHomeCookie(getCookieName(cookie)));
}

/**
 * The owner cookie's value for a home login. It's a one-way hash, so it can't be turned back into
 * the login.
 */
export function getOwnerId(sessionToken: string): string {
  return createHash("sha256").update(`gateway:${sessionToken}`).digest("base64url");
}

export function buildOwnerCookie(ownerId: string): string {
  return `${OWNER_COOKIE}=${ownerId}; HttpOnly; Secure; SameSite=Strict; Path=/`;
}

export function buildClearedCookie({ name, path }: { name: string; path: string }): string {
  return `${name}=; Path=${path}; Max-Age=0; Secure; SameSite=Lax`;
}
