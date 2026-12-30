// Kitchen's settings. Kitchen is Mealie, a recipe app that runs in Docker (docker-compose.yml).

import path from "node:path";
import { config as homeConfig, readAppAddress, readPositiveNumber } from "../../src/config.ts";

const port = readPositiveNumber("HOME_AI_KITCHEN_PORT", 9925);

export const kitchenConfig = {
  // The gateway's port (src/gateway).
  port,
  // The address people use. It's only another one behind a proxy, like "https://kitchen.example.com".
  address: readAppAddress("HOME_AI_KITCHEN_ADDRESS", `https://${homeConfig.publicHost}:${port}`),
  // Mealie itself, which only this machine can reach.
  mealieUrl: homeConfig.mealieUrl,
  // The recipes, photos and everything else Mealie saves.
  dataFolder: path.resolve(homeConfig.dataDir, "kitchen"),
  // The address the gateway's requests come from, as Mealie sees it: the Docker network's own
  // address, set in docker-compose.yml.
  proxyIp: "172.30.87.1",
  // Lets Mealie use the home login. `npm run kitchen:up` makes it and saves it in .env.
  loginSecret: process.env.HOME_AI_KITCHEN_LOGIN_SECRET || null,
};
