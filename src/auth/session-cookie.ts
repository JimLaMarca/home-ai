/**
 * The cookie that keeps you signed in.
 */
export const SESSION_COOKIE = "home_ai_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000; // 30 days

export type SessionCookieOptions = {
  /**
   * true when people use HTTPS, so the browser only sends the cookie over HTTPS
   */
  secure: boolean;
};

/**
 * Builds the login cookie. Only the exact name it came from gets it back, so other sites on the same domain don't.
 *
 * @param token the session token, or "" to clear the cookie
 */
export function buildSessionCookie(token: string, { secure }: SessionCookieOptions): string {
  return [
    `${SESSION_COOKIE}=${token}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    `Max-Age=${token ? SESSION_TTL_MS / 1000 : 0}`,
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

/**
 * Finds one cookie's value in a request's Cookie header.
 *
 * @param header the request's Cookie header
 * @param name the cookie to find
 * @returns its value, or undefined if it isn't there
 */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const equalsIndex = part.indexOf("=");
    if (equalsIndex > 0 && part.slice(0, equalsIndex).trim() === name) {
      return part.slice(equalsIndex + 1).trim() || undefined;
    }
  }
  return undefined;
}
