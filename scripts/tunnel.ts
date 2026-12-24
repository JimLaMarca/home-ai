import { spawn, type ChildProcess } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { describeApps } from "../src/apps.ts";
import { config, projectRoot } from "../src/config.ts";

type TunnelAddress = { hostname: string; port: number };

/**
 * Lists the names the tunnel answers to, and the port here that each one goes to.
 */
function listTunnelAddresses(): TunnelAddress[] {
  const apps = describeApps().flatMap((entry) =>
    entry.kind === "external" ? [{ hostname: new URL(entry.href).hostname, port: entry.app.port }] : [],
  );
  return [{ hostname: config.publicHost, port: config.webPort }, ...apps];
}

/**
 * Builds the settings for cloudflared, Cloudflare's tunnel program. JSON is also valid YAML, which is what it reads.
 * Any name that isn't listed gets a 404.
 */
export function buildTunnelSettings(tunnelId: string, addresses: TunnelAddress[]): string {
  const ingress = [
    ...addresses.map(({ hostname, port }) => ({ hostname, service: `http://127.0.0.1:${port}` })),
    { service: "http_status:404" },
  ];
  return JSON.stringify({ tunnel: tunnelId, ingress }, null, 2);
}

/**
 * Finds out why the tunnel can't run with these settings.
 *
 * @returns what to do about it, or null if it can
 */
export function getTunnelProblem(tunnelId: string, behindProxy: boolean): string | null {
  if (!/^[0-9a-f-]{36}$/.test(tunnelId))
    return "HOME_AI_TUNNEL has to be the tunnel's ID, from `cloudflared tunnel list`.";
  // Without this, the internet would get password logins, and every visitor would look like this computer.
  if (!behindProxy) return "It needs HOME_AI_BEHIND_PROXY=on.";
  return null;
}

/**
 * Connects this computer to its Cloudflare Tunnel. It reconnects by itself when the internet comes back.
 *
 * @returns the running program, or null if it couldn't start
 */
export function startTunnel(): ChildProcess | null {
  const problem = getTunnelProblem(config.tunnelId, config.behindProxy);
  if (problem) {
    console.log(`\nThe tunnel is off. ${problem}\n`);
    return null;
  }
  const settingsFile = path.join(config.dataDir, "tunnel.json");
  writeFileSync(settingsFile, buildTunnelSettings(config.tunnelId, listTunnelAddresses()));
  const options = ["--no-autoupdate", "--loglevel", "error", "--grace-period", "3s", "--config", settingsFile];
  const tunnel = spawn("cloudflared", ["tunnel", ...options, "run"], { cwd: projectRoot, stdio: "inherit" });
  let failed = false;
  tunnel.on("error", () => {
    failed = true;
    console.log("\nThe tunnel is off. Install cloudflared first: brew install cloudflared\n");
  });
  tunnel.on("exit", (code) => {
    if (code && !failed)
      console.log("\nThe tunnel stopped, see above. home-ai only works at home until you restart it.\n");
  });
  return tunnel;
}
