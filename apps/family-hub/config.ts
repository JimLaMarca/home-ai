// Family Hub's settings. It's a family calendar and to-do board that runs in Docker (docker-compose.yml).

import { config as homeConfig, readPositiveNumber } from "../../src/config.ts";

export const familyHubConfig = {
  // The port people use, which goes through the gateway in src/gateway.
  port: readPositiveNumber("HOME_AI_FAMILY_HUB_PORT", 8138),
  // Family Hub itself, which only this machine can reach.
  url: homeConfig.familyHubUrl,
  // The shared calendar's private link. Anyone who has it can read the calendar.
  calendarLink: (process.env.HOME_AI_FAMILY_CALENDAR_LINK ?? "").trim(),
  // Where to show the weather for, like "40.71, -74.01".
  weatherLocation: process.env.HOME_AI_WEATHER_LOCATION ?? "",
  // Lets the feeds container read your Govee sensors.
  goveeKey: (process.env.HOME_AI_GOVEE_KEY ?? "").trim(),
};
