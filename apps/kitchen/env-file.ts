import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";

/**
 * Saves a secret in the .env file. An existing value is replaced where it stands, and everything
 * else in the file stays as it is. Afterwards only your account can read the file.
 *
 * @param secret the setting's name and value, and a comment to put above it the first time
 */
export function saveSecret(envFile: string, secret: { name: string; value: string; comment: string }): void {
  const text = existsSync(envFile) ? readFileSync(envFile, "utf8") : "";
  const newLine = `${secret.name}=${secret.value}`;
  const existingLine = new RegExp(`^${secret.name}=.*$`, "m");
  const updated = existingLine.test(text)
    ? text.replace(existingLine, () => newLine)
    : `${text}${text && !text.endsWith("\n") ? "\n" : ""}\n# ${secret.comment}\n${newLine}\n`;
  writeFileSync(envFile, updated, { mode: 0o600 });
  chmodSync(envFile, 0o600); // mode above only counts for a new file
}
