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
 * This machine's name on the local network, like "macbook.local".
 */
export function getLocalHostname(): string {
  return `${os
    .hostname()
    .toLowerCase()
    .replace(/\.local$/, "")}.local`;
}

/**
 * The hostnames to accept: localhost, this machine's name (with and without .local, which is
 * how other devices find it over mDNS/Bonjour), its IP addresses, and any extras you list in
 * HOME_AI_ALLOWED_HOSTS.
 *
 * @param extraHostnames more names to allow, from HOME_AI_ALLOWED_HOSTS
 */
export function getAllowedHostnames(extraHostnames: string[] = []): Set<string> {
  const localName = getLocalHostname();
  const names = new Set(["localhost", "127.0.0.1", "[::1]", localName, localName.replace(/\.local$/, "")]);
  names.add(os.hostname().toLowerCase());
  for (const networkAddress of listNetworkAddresses()) {
    if (networkAddress.family === "IPv4") names.add(networkAddress.address);
    else if (networkAddress.family === "IPv6" && !networkAddress.scopeid) names.add(`[${networkAddress.address}]`);
  }
  for (const name of extraHostnames) names.add(name.trim().toLowerCase());
  return names;
}

/**
 * Checks a request's Host header against the allowed list.
 *
 * @param hostHeader the request's Host header, like "macbook.local:4321"
 * @param allowedHostnames from getAllowedHostnames()
 * @param port the port in the address people use; the header has to name it too
 * @param isHttps browsers leave out the usual port, which is 443 on HTTPS and 80 without it
 * @returns true if the header names an allowed hostname on our port
 */
export function isAllowedHost(
  hostHeader: string | undefined,
  allowedHostnames: Set<string>,
  port: number,
  isHttps: boolean,
): boolean {
  if (!hostHeader) return false;
  let url: URL;
  try {
    url = new URL(`${isHttps ? "https" : "http"}://${hostHeader}`);
  } catch {
    return false;
  }
  if (url.username || url.password || url.pathname !== "/" || url.search) return false;
  const requestPort = url.port || (isHttps ? "443" : "80");
  return requestPort === String(port) && allowedHostnames.has(url.hostname.toLowerCase());
}

/**
 * The addresses to print at startup, so you know what to type on another device.
 *
 * @param scheme "https" when the server runs HTTPS, otherwise "http"
 */
export function getNetworkUrls(port: number, scheme: "http" | "https"): string[] {
  const urls = [`${scheme}://${getLocalHostname()}:${port}`];
  for (const networkAddress of listNetworkAddresses()) {
    if (networkAddress.family === "IPv4" && !networkAddress.internal)
      urls.push(`${scheme}://${networkAddress.address}:${port}`);
  }
  return urls;
}

/**
 * Every address on every network interface (Wi-Fi, Ethernet, loopback).
 */
function listNetworkAddresses(): os.NetworkInterfaceInfo[] {
  return Object.values(os.networkInterfaces()).flatMap((addresses) => addresses ?? []);
}
