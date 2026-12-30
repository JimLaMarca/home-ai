import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openAccountDatabase } from "../../src/auth/account-database.ts";
import { Auth } from "../../src/auth/auth.ts";
import { PasskeySetups } from "../../src/auth/passkey-setups.ts";
import { Passkeys } from "../../src/auth/passkeys.ts";
import { SESSION_COOKIE } from "../../src/auth/session-cookie.ts";
import { UserStore } from "../../src/auth/users.ts";

export const PASSWORD = "a long test passphrase";

/**
 * Makes empty accounts in a temporary folder, for a test that needs people to sign in.
 */
export async function makeTestAccounts({ alwaysRequired = true, passkeyOrigin = "https://mac.local:4321" } = {}) {
  const folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-test-"));
  process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
  const passkeyOptions = { origin: passkeyOrigin, setups: new PasskeySetups() };
  const accounts = await openAccountDatabase(folder, passkeyOptions);
  const users = new UserStore(accounts);
  const passkeys = new Passkeys({ accounts, users, ...passkeyOptions });
  const auth = new Auth({ accounts, users, alwaysRequired });

  /**
   * Signs in someone whose password is PASSWORD.
   *
   * @returns their Cookie header
   */
  const signIn = async (username: string) => `${SESSION_COOKIE}=${await auth.startSession(username, PASSWORD)}`;
  return { folder, accounts, users, passkeys, auth, signIn };
}
