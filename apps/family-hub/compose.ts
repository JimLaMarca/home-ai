// Starts and stops Family Hub in Docker. `npm start` does this for you; these are for doing it by hand:
//   npm run family-hub:up
//   npm run family-hub:down      (your to-dos stay in data/family-hub)

import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config, roundLocation } from "../../src/config.ts";
import { readComposeAction, runCompose } from "../../src/containers/run-compose.ts";
import { familyHubConfig } from "./config.ts";
import { buildHubSettings } from "./hub-settings.ts";

const action = readComposeAction("family-hub");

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

if (action === "up") {
  try {
    saveHubSettings();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  if (!familyHubConfig.calendarLink)
    console.log("Family Hub has no calendar yet. Set HOME_AI_FAMILY_CALENDAR_LINK in .env to add yours.");
}

runCompose({
  action,
  alwaysRecreate: true,
  folder: import.meta.dirname,
  // The feeds container only runs when there's something for it to read. Stopping always includes it.
  profiles: hasWeather || hasRooms || action === "down" ? ["feeds"] : [],
  env: {
    FAMILY_HUB_SETTINGS: settingsFile,
    FAMILY_HUB_DATA: hubDataFolder,
    FAMILY_HUB_UID: String(process.getuid!()), // files it writes belong to you
    FAMILY_HUB_GID: String(process.getgid!()),
    FAMILY_HUB_HOST: config.publicHost,
    FAMILY_HUB_WEATHER_LOCATION: weatherLocation,
    FAMILY_HUB_GOVEE_KEY: familyHubConfig.goveeKey,
    FAMILY_HUB_ORIGIN: `https://${config.publicHost}:${familyHubConfig.port}`,
  },
});
