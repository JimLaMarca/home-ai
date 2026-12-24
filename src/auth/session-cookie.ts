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
  /**
   * The domain to share it with, like "example.com", when apps have names of their own. Without it, only the exact
   * name it came from gets the cookie.
   */
  cookieDomain?: string;
};

/**
 * @param token the session token, or "" to clear the cookie
 * @returns the Set-Cookie headers to send. With a domain, the first one clears a cookie from before the domain was
 *   set, since browsers would keep sending that one too
 */
export function buildSessionCookies(token: string, { secure, cookieDomain }: SessionCookieOptions): string[] {
  const build = (value: string, domain?: string) =>
    [
      `${SESSION_COOKIE}=${value}`,
      "HttpOnly",
      "SameSite=Strict",
      "Path=/",
      `Max-Age=${value ? SESSION_TTL_MS / 1000 : 0}`,
      ...(domain ? [`Domain=${domain}`] : []),
      ...(secure ? ["Secure"] : []),
    ].join("; ");
  return cookieDomain ? [build(""), build(token, cookieDomain)] : [build(token)];
}

/**
 * Checks that people stay signed in when they go from home to an app with a name of its own.
 *
 * @param hostnames the names of home and its apps
 * @returns what's wrong, or null if one cookie reaches all of them
 */
export function findCookieDomainProblem(hostnames: string[], cookieDomain: string): string | null {
  const wanted = [...new Set(hostnames)];
  if (!cookieDomain)
    return wanted.length > 1
      ? `Set HOME_AI_COOKIE_DOMAIN to the domain that ${wanted.join(", ")} are on, or people can't stay signed in.`
      : null;
  const outside = wanted.filter((name) => name !== cookieDomain && !name.endsWith(`.${cookieDomain}`));
  return outside.length > 0 ? `HOME_AI_COOKIE_DOMAIN is ${cookieDomain}, but ${outside.join(", ")} isn't on it.` : null;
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
