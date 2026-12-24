import net from "node:net";

/**
 * What the browser should refuse on our pages. Kitchen and Family Hub are on the same host with other ports, and
 * browsers count those as the same site, so nothing may show our pages in a frame.
 *
 * MUI adds its styles while the page runs, so inline styles have to be allowed. Scripts only come from here.
 */
const CONTENT_POLICY = [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

/**
 * The security headers for every answer from the main port.
 *
 * @param httpsHost the name people use, or null without HTTPS. Browsers only get told to always use HTTPS when it's
 *   a real domain: with our own certificate, that would lock out a device that doesn't trust it yet.
 */
export function buildSecurityHeaders(httpsHost: string | null): Record<string, string> {
  const isRealDomain = httpsHost?.includes(".") && !httpsHost.endsWith(".local") && net.isIP(httpsHost) === 0;
  return {
    "content-security-policy": CONTENT_POLICY,
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "same-origin",
    ...(isRealDomain ? { "strict-transport-security": `max-age=${ONE_YEAR_SECONDS}` } : {}),
  };
}
