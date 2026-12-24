// Copies accounts from data/users.json, where they lived before Better Auth. Remove this file,
// its test, and the parts of scripts/user.ts and src/server.ts that use it once that's done.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { AccountDatabase } from "./account-database.ts";
import { UserError, UserStore } from "./users.ts";

type OldUser = { username: string; admin: boolean; createdAt: string; email?: string; apps?: string[] };
type OldUsersFile = { users?: OldUser[]; formerUsernames?: string[] };

/**
 * Copies the accounts that aren't here yet. It can't copy passwords, so nobody can sign in until
 * they have a new one. The old file stays as it is.
 *
 * @param file usually data/users.json
 * @returns the usernames it copied
 * @throws UserError if there's no old file
 */
export async function importOldAccounts(file: string, accounts: AccountDatabase): Promise<string[]> {
  if (!existsSync(file)) throw new UserError("There's no users.json to copy accounts from.");
  const { users: oldUsers = [], formerUsernames = [] } = JSON.parse(readFileSync(file, "utf8")) as OldUsersFile;
  const users = new UserStore(accounts);
  const copied: string[] = [];
  for (const { username, admin, createdAt, email, apps } of oldUsers) {
    if (await users.get(username)) continue;
    const unknownPassword = randomBytes(32).toString("base64url");
    const { id } = await users.add(username, unknownPassword, admin, apps);
    await users.setAdmin(username, admin); // the first account is always made an admin
    if (email) await users.setEmail(username, email);
    await (await accounts.$context).internalAdapter.updateUser(id, { createdAt: new Date(createdAt) });
    copied.push(username);
  }
  for (const username of formerUsernames) await users.reserveUsername(username);
  return copied;
}
