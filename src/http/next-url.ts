/**
 * Works out where to send someone after they sign in. Only a page on this server, or on one of
 * our apps' own addresses, is allowed, so a link to our login page can't bounce people to some
 * other site.
 *
 * @param next what the link asked for, like "/ai/" or "https://mac.local:9925/recipes"
 * @param homeOrigin this server's origin, like "https://mac.local:4321"
 * @param appOrigins the exact origins of apps on other ports
 * @returns a safe address: a path for pages here, a full URL for other apps, "/" if not allowed
 */
export function getSafeNextUrl(next: string | null, homeOrigin: string, appOrigins: string[] = []): string {
  if (!next) return "/";
  let url: URL;
  try {
    url = new URL(next, homeOrigin);
  } catch {
    return "/";
  }
  if (url.username || url.password) return "/";
  if (url.origin !== homeOrigin) return appOrigins.includes(url.origin) ? url.href : "/";
  // A path starting with "//" would be read as another site's address, and going back to the
  // login page would go in circles.
  if (url.pathname.startsWith("//") || url.pathname === "/login") return "/";
  return url.pathname + url.search + url.hash;
}
