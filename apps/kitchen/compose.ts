// Starts and stops Mealie in Docker:
//   npm run kitchen:up
//   npm run kitchen:down      (your recipes stay in data/kitchen)

import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { config, projectRoot } from "../../src/config.ts";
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

/**
 * Makes the secret Mealie and the home server share, the first time, and saves it in .env.
 */
function createLoginSecret(): string {
  const secret = randomBytes(32).toString("base64url");
  const comment = "# Lets Kitchen use the home login. Made by `npm run kitchen:up`.";
  const envFile = path.join(projectRoot, ".env");
  appendFileSync(envFile, `\n${comment}\nHOME_AI_KITCHEN_LOGIN_SECRET=${secret}\n`, { mode: 0o600 });
  chmodSync(envFile, 0o600); // it holds a secret now, so only your account may read it
  console.log("Saved a new login secret for Kitchen in .env. Restart the home server (npm start) to use it.");
  return secret;
}

const caFile = path.resolve(config.certDir, "ca.crt");
if (!existsSync(caFile)) {
  console.error("Kitchen needs HTTPS. Run `npm run cert` first.");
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
    KITCHEN_CA: caFile,
    KITCHEN_HOME_HOST: config.publicHost,
    KITCHEN_OIDC_URL: `https://${config.publicHost}:${config.webPort}/oidc/.well-known/openid-configuration`,
    KITCHEN_LOGIN_SECRET: kitchenConfig.loginSecret ?? (process.argv[2] === "up" ? createLoginSecret() : "not needed to stop"),
  },
});
if (result.error) console.error(`Couldn't run docker (${result.error.message}). Is OrbStack installed?`);
process.exit(result.status ?? 1);
