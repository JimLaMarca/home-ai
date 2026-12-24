// Starts and stops Family Hub in Docker. `npm start` does this for you; these are for doing it by hand:
//   npm run family-hub:up
//   npm run family-hub:down      (your to-dos stay in data/family-hub)

import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config, roundLocation } from "../../src/config.ts";
import { familyHubConfig } from "./config.ts";
import { buildHubSettings } from "./hub-settings.ts";

const actions: Record<string, string[]> = {
  // --force-recreate: so it always reads the latest settings. --wait: until it says it's ready.
  up: ["up", "--detach", "--force-recreate", "--wait"],
  down: ["down"],
};
const actionName = process.argv[2] ?? "";
const action = actions[actionName];
if (!action) {
  console.error("Use: npm run family-hub:up | npm run family-hub:down");
  process.exit(1);
}

const folder = path.resolve(config.dataDir, "family-hub");
const settingsFile = path.join(folder, "config.json");
const hubDataFolder = path.join(folder, "data");

let weatherLocation = "";
try {
  weatherLocation = roundLocation(config.weatherLocation);
} catch (error) {
  console.error(`${(error as Error).message} The weather stays off.`);
}
const hasWeather = weatherLocation !== "";
const hasRooms = familyHubConfig.goveeKey !== "";

/**
 * Saves the settings Family Hub reads when it starts. They hold the calendar link, so only your
 * account can open the file.
 */
function saveHubSettings(): void {
  mkdirSync(hubDataFolder, { recursive: true, mode: 0o700 });
  const { calendarLink } = familyHubConfig;
  writeFileSync(settingsFile, buildHubSettings({ calendarLink, hasWeather, hasRooms }), { mode: 0o600 });
  chmodSync(settingsFile, 0o600); // mode above only counts for a new file
}

if (actionName === "up") {
  try {
    saveHubSettings();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  if (!familyHubConfig.calendarLink)
    console.log("Family Hub has no calendar yet. Set HOME_AI_FAMILY_CALENDAR_LINK in .env to add yours.");
}

// The feeds container only runs when there's something for it to read. Stopping always includes it.
const profile = hasWeather || hasRooms || actionName === "down" ? ["--profile", "feeds"] : [];
const composeFile = path.join(import.meta.dirname, "docker-compose.yml");
// Compose reads a nearby .env on its own. Ours has secrets Family Hub doesn't need, so it gets none.
const result = spawnSync(
  "docker",
  ["compose", "--env-file", "/dev/null", "--file", composeFile, ...profile, ...action],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      FAMILY_HUB_SETTINGS: settingsFile,
      FAMILY_HUB_DATA: hubDataFolder,
      FAMILY_HUB_UID: String(process.getuid!()), // files it writes belong to you
      FAMILY_HUB_GID: String(process.getgid!()),
      FAMILY_HUB_HOST: config.publicHost,
      FAMILY_HUB_WEATHER_LOCATION: weatherLocation,
      FAMILY_HUB_GOVEE_KEY: familyHubConfig.goveeKey,
      FAMILY_HUB_ORIGIN: `https://${config.publicHost}:${familyHubConfig.port}`,
    },
  },
);
if (result.error)
  console.error(`Couldn't run docker (${result.error.message}). Is OrbStack or Docker Desktop installed?`);
process.exit(result.status ?? 1);
