/**
 * The cookie that keeps you signed in.
 */
export const SESSION_COOKIE = "home_ai_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000; // 30 days

/**
 * Secure: only send the cookie over HTTPS. Set it whenever the server runs HTTPS.
 *
 * @param token the session token, or "" to clear the cookie
 * @param secure true over HTTPS, so the browser only sends it over HTTPS
 * @param maxAgeSec how long the browser keeps it; 0 deletes it
 * @returns the Set-Cookie header value
 */
export function buildSessionCookie(token: string, secure: boolean, maxAgeSec = SESSION_TTL_MS / 1000): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

export function buildClearedSessionCookie(secure: boolean): string {
  return buildSessionCookie("", secure, 0);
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
