// Starts and stops Mealie in Docker. `npm start` does this for you; these are for doing it by hand:
//   npm run kitchen:up
//   npm run kitchen:down      (your recipes stay in data/kitchen)

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { config, projectRoot } from "../../src/config.ts";
import { readComposeAction, runCompose } from "../../src/containers/run-compose.ts";
import { kitchenConfig } from "./config.ts";
import { saveSecret } from "./env-file.ts";

const action = readComposeAction("kitchen");

/**
 * Makes the secret Mealie and the home server share, the first time, and saves it in .env.
 */
function createLoginSecret(): string {
  const secret = randomBytes(32).toString("base64url");
  saveSecret(path.join(projectRoot, ".env"), {
    name: "HOME_AI_KITCHEN_LOGIN_SECRET",
    value: secret,
    comment: "Lets Kitchen use the home login. Made by `npm run kitchen:up`.",
  });
  console.log("Saved a new login secret for Kitchen in .env. If home-ai is running, restart it to use the secret.");
  return secret;
}

const caFile = path.resolve(config.certDir, "ca.crt");
const hasOwnCertificate = existsSync(caFile);
if (!hasOwnCertificate && !config.behindProxy) {
  console.error("Kitchen needs HTTPS. Run `npm run cert` first.");
  process.exit(1);
}
const dataFolder = path.resolve(config.dataDir, "kitchen");
mkdirSync(dataFolder, { recursive: true, mode: 0o700 });

runCompose({
  action,
  folder: import.meta.dirname,
  env: {
    KITCHEN_DATA: dataFolder,
    KITCHEN_URL: kitchenConfig.address,
    KITCHEN_UID: String(process.getuid!()), // files Mealie writes belong to you
    KITCHEN_GID: String(process.getgid!()),
    KITCHEN_PROXY_IP: kitchenConfig.proxyIp,
    // A proxy has a certificate that Mealie trusts by itself, so there may be none to pass along.
    KITCHEN_CA: hasOwnCertificate ? caFile : "/dev/null",
    KITCHEN_CA_PATH: hasOwnCertificate ? "/certs/ca.crt" : "",
    // Behind a proxy, Mealie looks up the real address like everyone else. This name is one nobody uses.
    KITCHEN_HOME_HOST: config.behindProxy ? "not-used.invalid" : config.publicHost,
    KITCHEN_OIDC_URL: `${new URL(`https://${config.publicHost}:${config.publicPort}`).origin}/oidc/.well-known/openid-configuration`,
    KITCHEN_LOGIN_SECRET: kitchenConfig.loginSecret ?? (action === "up" ? createLoginSecret() : "not needed to stop"),
  },
});
