import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const KEY_BYTES = 32;

export function getKeyFile(dataFolder: string): string {
  return path.join(dataFolder, "backup.key");
}

/**
 * Reads the key that opens the backups, or null if there's none yet.
 */
export function readKey(dataFolder: string): string | null {
  const file = getKeyFile(dataFolder);
  return existsSync(file) ? readFileSync(file, "utf8").trim() : null;
}

/**
 * Makes the key and saves it. It never replaces one that's there, since that one opens the older backups.
 */
export function createKey(dataFolder: string): string {
  const key = randomBytes(KEY_BYTES).toString("base64url");
  writeFileSync(getKeyFile(dataFolder), `${key}\n`, { mode: 0o600, flag: "wx" });
  return key;
}

/**
 * @throws if it isn't a whole key
 */
export function parseKey(key: string): Buffer {
  const bytes = Buffer.from(key.trim(), "base64url");
  if (bytes.length !== KEY_BYTES) throw new Error("That isn't a whole backup key. It has 43 characters.");
  return bytes;
}
