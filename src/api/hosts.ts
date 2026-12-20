// Which addresses the web server answers to.
//
// Every request names the address it was sent to in its Host header. Answering only to
// addresses we know (this machine's names and IPs, plus any you add) blocks "DNS rebinding":
// a page on some other site pointing its own domain at this server to reach it through your
// browser. That site's domain will never be on the list.

import os from "node:os";

export function isLoopback(bindHost: string): boolean {
  return bindHost === "127.0.0.1" || bindHost === "localhost" || bindHost === "::1";
}

/**
 * The hostnames to accept: localhost, this machine's name (with and without .local, which is
 * how other devices find it over mDNS/Bonjour), its IP addresses, and any extras you list in
 * HOME_AI_ALLOWED_HOSTS.
 */
export function allowedHostnames(extra: string[] = []): Set<string> {
  const names = new Set(["localhost", "127.0.0.1", "[::1]"]);
  const host = os.hostname().toLowerCase();
  names.add(host);
  names.add(host.endsWith(".local") ? host.slice(0, -".local".length) : `${host}.local`);
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const a of addresses ?? []) {
      if (a.family === "IPv4") names.add(a.address);
      else if (a.family === "IPv6" && !a.scopeid) names.add(`[${a.address}]`);
    }
  }
  for (const name of extra) names.add(name.trim().toLowerCase());
  return names;
}

/** True if the Host header names an allowed hostname on our port. */
export function isAllowedHost(header: string | undefined, allowed: Set<string>, port: number): boolean {
  if (!header) return false;
  let url: URL;
  try {
    url = new URL(`http://${header}`);
  } catch {
    return false;
  }
  if (url.username || url.password || url.pathname !== "/" || url.search) return false;
  const requestPort = url.port || "80";
  return requestPort === String(port) && allowed.has(url.hostname.toLowerCase());
}

/** Addresses to print at startup so you know what to type on another device. */
export function lanUrls(port: number, scheme: "http" | "https"): string[] {
  const urls = [`${scheme}://${os.hostname().toLowerCase().replace(/\.local$/, "")}.local:${port}`];
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const a of addresses ?? []) {
      if (a.family === "IPv4" && !a.internal) urls.push(`${scheme}://${a.address}:${port}`);
    }
  }
  return urls;
}
