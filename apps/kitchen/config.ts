// Kitchen's settings. Kitchen is Mealie, a recipe app that runs in Docker (docker-compose.yml).

import { readPositiveNumber } from "../../src/config.ts";

export const kitchenConfig = {
  // The port people use, which goes through the gateway in src/gateway.
  port: readPositiveNumber("HOME_AI_KITCHEN_PORT", 9925),
  // Mealie itself, which only this machine can reach.
  mealieUrl: process.env.HOME_AI_MEALIE_URL ?? "http://127.0.0.1:9000",
  // The address the gateway's requests come from, as Mealie sees it: the Docker network's own
  // address, set in docker-compose.yml.
  proxyIp: "172.30.87.1",
};
