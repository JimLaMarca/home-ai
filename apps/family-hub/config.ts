// Family Hub's settings. It's a family calendar and to-do board that runs in Docker (docker-compose.yml).

import path from "node:path";
import { config as homeConfig, readAppAddress, readPositiveNumber } from "../../src/config.ts";

const folder = path.resolve(homeConfig.dataDir, "family-hub");
const port = readPositiveNumber("HOME_AI_FAMILY_HUB_PORT", 8138);

export const familyHubConfig = {
  // The gateway's port (src/gateway).
  port,
  // The address people use. It's only another one behind a proxy, like "https://family.example.com".
  address: readAppAddress("HOME_AI_FAMILY_HUB_ADDRESS", `https://${homeConfig.publicHost}:${port}`),
  // Family Hub itself, which only this machine can reach.
  url: homeConfig.familyHubUrl,
  // The settings it reads when it starts, and the to-dos it saves.
  settingsFile: path.join(folder, "config.json"),
  dataFolder: path.join(folder, "data"),
  calendarLink: homeConfig.familyCalendarLink,
  // Lets the feeds container read your Govee sensors.
  goveeKey: (process.env.HOME_AI_GOVEE_KEY ?? "").trim(),
};
