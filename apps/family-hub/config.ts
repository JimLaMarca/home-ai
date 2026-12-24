// Family Hub's settings. It's a family calendar and to-do board that runs in Docker (docker-compose.yml).

import { config as homeConfig, readAppAddress, readPositiveNumber } from "../../src/config.ts";

const port = readPositiveNumber("HOME_AI_FAMILY_HUB_PORT", 8138);

export const familyHubConfig = {
  // The gateway's port (src/gateway).
  port,
  // The address people use. It's only another one behind a proxy, like "https://family.example.com".
  address: readAppAddress("HOME_AI_FAMILY_HUB_ADDRESS", `https://${homeConfig.publicHost}:${port}`),
  // Family Hub itself, which only this machine can reach.
  url: homeConfig.familyHubUrl,
  calendarLink: homeConfig.familyCalendarLink,
  // Lets the feeds container read your Govee sensors.
  goveeKey: (process.env.HOME_AI_GOVEE_KEY ?? "").trim(),
};
