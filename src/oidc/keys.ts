import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { JWK } from "oidc-provider";

export type OidcKeys = {
  /**
   * signs the "this is jim" messages, so apps can tell they really came from here
   */
  signingKey: JWK;
  /**
   * signs the login service's own cookies
   */
  cookieKey: string;
};

/**
 * Loads the login service's keys, making them the first time. The file is a secret: anyone who
 * has it can sign in to the apps as anyone.
 *
 * @param file usually data/oidc/keys.json
 */
export function loadOidcKeys(file: string): OidcKeys {
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as OidcKeys;

  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const signingKey = {
    ...privateKey.export({ format: "jwk" }),
    use: "sig",
    alg: "RS256",
    kid: randomBytes(8).toString("hex"),
  } as JWK;
  const keys: OidcKeys = { signingKey, cookieKey: randomBytes(32).toString("base64url") };
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(keys, null, 2)}\n`, { mode: 0o600 });
  return keys;
}
