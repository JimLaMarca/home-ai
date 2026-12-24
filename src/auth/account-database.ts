import { randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { username } from "better-auth/plugins";
import { getUsernameProblem, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, normalizeUsername } from "./account-rules.ts";
import { createPasskeyPlugin, PASSKEY_COOKIE, type PasskeyPluginOptions } from "./passkey-plugin.ts";
import { PasskeySetups } from "./passkey-setups.ts";
import { sessionStarter } from "./session-starter.ts";
import { SESSION_COOKIE, SESSION_TTL_MS } from "./session-cookie.ts";

export type AccountDatabase = Awaited<ReturnType<typeof openAccountDatabase>>;

/**
 * Loads the key that signs login cookies, making it the first time. It's kept out of the
 * database, so a copy of the database alone can't be used to sign in.
 */
function loadCookieKey(file: string): string {
  if (!existsSync(file)) writeFileSync(file, `${randomBytes(32).toString("base64url")}\n`, { mode: 0o600 });
  return readFileSync(file, "utf8").trim();
}

/**
 * Opens the accounts and logins, making the database the first time. Better Auth does the parts
 * that are easy to get wrong: storing passwords, checking them and passkeys, and keeping people signed in.
 *
 * Only call it from our own code, and never connect its web addresses (auth.handler) to the
 * server. They'd let anyone who's signed in change their own username, and Kitchen and the AI's
 * logs find people by username.
 *
 * @param folder usually data/. Holds auth.db and auth.key, which only your account can read.
 * @param passkeys only the server needs this, since nothing else signs people in with one
 */
export async function openAccountDatabase(
  folder: string,
  passkeys: PasskeyPluginOptions = { origin: "http://localhost", setups: new PasskeySetups() },
) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = path.join(folder, "auth.db");
  closeSync(openSync(file, "a", 0o600)); // SQLite would let everyone on this computer read it

  const accounts = betterAuth({
    baseURL: "http://localhost", // it wants one, but nothing uses it
    secret: loadCookieKey(path.join(folder, "auth.key")),
    database: new DatabaseSync(file, { timeout: 5000 }), // wait if `npm run user` is saving right now
    telemetry: { enabled: false },
    logger: { disabled: true }, // home-ai logs sign-ins itself
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
    },
    session: { expiresIn: SESSION_TTL_MS / 1000, disableSessionRefresh: true },
    advanced: {
      useSecureCookies: false, // we add Secure ourselves
      cookies: { session_token: { name: SESSION_COOKIE }, [PASSKEY_COOKIE]: { name: PASSKEY_COOKIE } },
    },
    user: {
      additionalFields: {
        admin: { type: "boolean", required: true, defaultValue: false, input: false },
        apps: { type: "string[]", required: false, input: false }, // empty means every app
        textAddress: { type: "string", required: false, input: false },
      },
    },
    plugins: [
      createPasskeyPlugin(passkeys),
      sessionStarter,
      username({
        minUsernameLength: 1,
        maxUsernameLength: 32,
        usernameNormalization: normalizeUsername,
        usernameValidator: (name) => getUsernameProblem(name) === null,
      }),
      {
        id: "former-usernames",
        schema: { formerUsername: { fields: { username: { type: "string", required: true, unique: true } } } },
      },
    ],
  });
  await (await getMigrations(accounts.options)).runMigrations();
  return accounts;
}
