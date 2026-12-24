import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openAccountDatabase } from "../../src/auth/account-database.ts";
import { Auth } from "../../src/auth/auth.ts";
import { SESSION_COOKIE } from "../../src/auth/session-cookie.ts";
import { UserStore } from "../../src/auth/users.ts";

export const PASSWORD = "a long test passphrase";

/**
 * Makes empty accounts in a temporary folder, for a test that needs people to sign in.
 */
export async function makeTestAccounts({ alwaysRequired = true } = {}) {
  const folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-test-"));
  const accounts = await openAccountDatabase(folder);
  const users = new UserStore(accounts);
  const auth = new Auth({ accounts, users, alwaysRequired });

  /**
   * Signs in someone whose password is PASSWORD.
   *
   * @returns their Cookie header
   */
  const signIn = async (username: string) => `${SESSION_COOKIE}=${await auth.startSession(username, PASSWORD)}`;
  return { folder, accounts, users, auth, signIn };
}
