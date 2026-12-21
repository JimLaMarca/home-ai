// Starts and stops Mealie in Docker:
//   npm run kitchen:up
//   npm run kitchen:down      (your recipes stay in data/kitchen)

import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { config } from "../../src/config.ts";
import { kitchenConfig } from "./config.ts";

const actions: Record<string, string[]> = {
  up: ["up", "--detach", "--wait"], // --wait: until Mealie says it's ready
  down: ["down"],
};
const action = actions[process.argv[2] ?? ""];
if (!action) {
  console.error("Use: npm run kitchen:up | npm run kitchen:down");
  process.exit(1);
}

const dataFolder = path.resolve(config.dataDir, "kitchen");
mkdirSync(dataFolder, { recursive: true, mode: 0o700 });

const composeFile = path.join(import.meta.dirname, "docker-compose.yml");
// Compose reads a nearby .env on its own. Ours has secrets Mealie doesn't need, so it gets none.
const result = spawnSync("docker", ["compose", "--env-file", "/dev/null", "--file", composeFile, ...action], {
  stdio: "inherit",
  env: {
    ...process.env,
    KITCHEN_DATA: dataFolder,
    KITCHEN_URL: `https://${config.publicHost}:${kitchenConfig.port}`,
    KITCHEN_UID: String(process.getuid!()), // files Mealie writes belong to you
    KITCHEN_GID: String(process.getgid!()),
    KITCHEN_PROXY_IP: kitchenConfig.proxyIp,
  },
});
if (result.error) console.error(`Couldn't run docker (${result.error.message}). Is OrbStack installed?`);
process.exit(result.status ?? 1);
