// The home server's settings. Environment variables override the defaults. Each app has its own
// config.ts for settings only it uses.

import path from "node:path";
import { getLocalHostname } from "./http/hosts.ts";

/**
 * Reads a number setting from the environment, or uses the fallback if it isn't set.
 *
 * @param name the environment variable, like "HOME_AI_PORT"
 * @param fallback the value to use when it isn't set
 * @throws if it's set to something that isn't a positive number
 */
export function readPositiveNumber(name: string, fallback: number): number {
  const rawValue = process.env[name];
  const value = rawValue === undefined ? fallback : Number(rawValue);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value;
}

/**
 * Reads a location like "40.7128, -74.0060" and rounds it to about half a mile. That's plenty for
 * weather, and the weather service doesn't learn your exact address.
 *
 * @returns it as "40.71,-74.01", or "" if there's none
 * @throws if it isn't a latitude and a longitude
 */
export function roundLocation(location: string): string {
  if (!location.trim()) return "";
  const parts = location.split(",").map((part) => (part.trim() ? Number(part) : NaN));
  const [latitude, longitude] = parts;
  const isValid = parts.length === 2 && Math.abs(latitude!) <= 90 && Math.abs(longitude!) <= 180;
  if (!isValid) throw new Error('HOME_AI_WEATHER_LOCATION should be a latitude and longitude, like "40.71, -74.01".');
  return `${latitude!.toFixed(2)},${longitude!.toFixed(2)}`;
}

/**
 * Reads the link of a public holiday calendar that everyone gets: US holidays, unless the setting has another one or
 * says "off".
 */
function readHolidaysLink(): string {
  const usHolidays =
    "https://calendar.google.com/calendar/ical/en.usa%23holiday%40group.v.calendar.google.com/public/basic.ics";
  const setting = (process.env.HOME_AI_HOLIDAYS_LINK ?? "").trim();
  return setting === "off" ? "" : setting || usHolidays;
}

/**
 * Reads the address people use for an app that has a name of its own, like "https://kitchen.example.com".
 *
 * @param name the environment variable, like "HOME_AI_KITCHEN_ADDRESS"
 * @param fallback the address to use when it isn't set
 * @returns just the origin, without an ending slash
 * @throws if it isn't an https address, or has more than a name and a port
 */
export function readAppAddress(name: string, fallback: string): string {
  const url = URL.parse(process.env[name]?.trim() || fallback);
  if (url?.protocol !== "https:" || url.href !== `${url.origin}/`)
    throw new Error(`${name} should be an address like "https://kitchen.example.com"`);
  return url.origin;
}

export const projectRoot = path.resolve(import.meta.dirname, "..");

const webPort = readPositiveNumber("HOME_AI_PORT", 4321);

export const config = {
  dataDir: process.env.HOME_AI_DATA ?? path.join(projectRoot, "data"), // users and sessions
  certDir: path.join(projectRoot, "certs"), // made by `npm run cert`

  // Services on this computer. The apps use them, and the server status check looks at them.
  ollamaUrl: process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434",
  mealieUrl: process.env.HOME_AI_MEALIE_URL ?? "http://127.0.0.1:9000",
  familyHubUrl: process.env.HOME_AI_FAMILY_HUB_URL ?? "http://127.0.0.1:8137",

  // Where to get the weather for, like "40.71, -74.01". Round it with roundLocation before it's sent anywhere.
  weatherLocation: process.env.HOME_AI_WEATHER_LOCATION ?? "",

  // The family calendar's private link. Anyone who has it can read the calendar.
  familyCalendarLink: (process.env.HOME_AI_FAMILY_CALENDAR_LINK ?? "").trim(),
  holidaysLink: readHolidaysLink(),

  // For the apps in containers, which don't know this computer's own time zone.
  timeZone: process.env.HOME_AI_TIME_ZONE || Intl.DateTimeFormat().resolvedOptions().timeZone,

  // By default only this machine can reach the server. HOME_AI_HOST=0.0.0.0 opens it to your
  // network, which requires HTTPS and at least one user account (see src/server.ts).
  webPort,
  // The port in the address people use. It's only another one when a proxy in front of home-ai handles HTTPS.
  publicPort: readPositiveNumber("HOME_AI_PUBLIC_PORT", webPort),
  // "on" when home-ai is only reachable through your own proxy, like Caddy. Then it trusts the proxy to say which
  // device a request came from, and to handle HTTPS.
  behindProxy: process.env.HOME_AI_BEHIND_PROXY === "on",
  webHost: process.env.HOME_AI_HOST ?? "127.0.0.1",
  webAllowedHosts: (process.env.HOME_AI_ALLOWED_HOSTS ?? "").split(",").filter((hostname) => hostname.trim()),

  // The one name to use for this server in links between apps. A login only carries over between
  // apps on the same name.
  publicHost: (process.env.HOME_AI_PUBLIC_HOST ?? getLocalHostname()).trim().toLowerCase(),

  // Behind a proxy, anyone on the internet can reach the login page. A password can be guessed or typed into a fake
  // page, so there it's passkeys only.
  passwordsAllowed: process.env.HOME_AI_BEHIND_PROXY !== "on",

  // A second way in from your own network, for when the internet is down. It takes passwords, and the proxy never
  // sends anyone there. Only used behind a proxy, and null when there isn't one.
  localPort: process.env.HOME_AI_LOCAL_PORT ? readPositiveNumber("HOME_AI_LOCAL_PORT", 4322) : null,

  // The ID of a Cloudflare Tunnel that `npm start` runs, or "" for none.
  tunnelId: (process.env.HOME_AI_TUNNEL ?? "").trim(),

  // "on" makes `npm start` install new versions from the main branch on GitHub by itself.
  updatesEnabled: process.env.HOME_AI_AUTO_UPDATE === "on",

  // Where the backup program is, or "" for no backups.
  backupProgramFolder: (process.env.HOME_AI_BACKUPS ?? "").trim(),

  // Everything home-ai prints. It's in its own folder, since the AI's logs are in the one above.
  serverLogFile: path.join(process.env.HOME_AI_LOG_DIR ?? path.join(projectRoot, "logs"), "server", "home-ai.log"),

  // Other apps on this computer to show admins, with their logs (see parseOtherApps). "" for none.
  otherApps: (process.env.HOME_AI_OTHER_APPS ?? "").trim(),

  // HTTPS. By default the server uses certs/server.crt and certs/server.key if they exist
  // (`npm run cert` makes them). Point these at other files, e.g. a real certificate for your
  // domain later. HOME_AI_TLS=off forces plain HTTP (only allowed for local-only use).
  tlsEnabled: process.env.HOME_AI_TLS !== "off",
  tlsCertFile: process.env.HOME_AI_TLS_CERT ?? path.join(projectRoot, "certs", "server.crt"),
  tlsKeyFile: process.env.HOME_AI_TLS_KEY ?? path.join(projectRoot, "certs", "server.key"),
};

/**
 * The address people use for home, like "https://mac.local:4321". Passkeys and links from the People page are for
 * this one address.
 */
export function getHomeOrigin(): string {
  return new URL(`https://${config.publicHost}:${config.publicPort}`).origin; // leaves out the port when it's 443
}
