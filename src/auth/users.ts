// User accounts, stored by Better Auth in data/auth.db (see ./account-database.ts). Managed on
// the People page, or with `npm run user` (scripts/user.ts). Changes work right away, even when
// they come from the command line while the server is running.

import type { AccountDatabase } from "./account-database.ts";
import { RequestError } from "../http/request-error.ts";
import { getPasswordProblem, getUsernameProblem, normalizeUsername } from "./account-rules.ts";
import { cleanTextAddress } from "./text-address.ts";

export type UserRecord = {
  id: string; // stays with the account; a new account with the same name gets another one
  username: string;
  admin: boolean; // admins see every user's run logs, plus the terminal chat's
  createdAt: string; // ISO time
  email?: string; // given to apps with their own accounts; missing means a stand-in address
  apps?: string[]; // apps this user may open; missing means every app
  textAddress?: string; // where jobs text them: a phone number, or an iMessage email
};

/**
 * An account the way the database has it. Everyone has an email there, even if it's a stand-in.
 */
type UserRow = {
  id: string;
  username: string;
  admin: boolean;
  createdAt: Date;
  email: string;
  apps: string[] | null;
  textAddress: string | null;
};

// Accounts in Kitchen that aren't people: its built-in admin, and the AI's own account. Kitchen
// finds your account by name, so an invited person with one of these names could end up in it.
const RESERVED_USERNAMES = new Set(["admin", "changeme", "home-ai"]);

/**
 * What Better Auth calls signing in with a password.
 */
const PASSWORD_PROVIDER = "credential";

export class UserError extends RequestError {}

/**
 * The address for someone who didn't give one. It can't receive mail, and stays the same if the
 * server's name changes.
 */
export function getStandInEmail(username: string): string {
  return `${username}@home.local`;
}

function toUserRecord({ id, username, admin, createdAt, email, apps, textAddress }: UserRow): UserRecord {
  return {
    id,
    username,
    admin,
    createdAt: createdAt.toISOString(),
    ...(email === getStandInEmail(username) ? {} : { email }),
    ...(apps ? { apps } : {}),
    ...(textAddress ? { textAddress } : {}),
  };
}

export class UserStore {
  #accounts: AccountDatabase;
  #lastChange: Promise<unknown> = Promise.resolve();

  constructor(accounts: AccountDatabase) {
    this.#accounts = accounts;
  }

  /**
   * Every account, oldest first.
   */
  async list(): Promise<UserRecord[]> {
    const { adapter } = await this.#accounts.$context;
    const limit = Math.max(await this.count(), 1); // without one, it stops at 100
    const rows = await adapter.findMany<UserRow>({
      model: "user",
      limit,
      sortBy: { field: "createdAt", direction: "asc" },
    });
    return rows.map(toUserRecord);
  }

  async count(): Promise<number> {
    return (await this.#accounts.$context).internalAdapter.countTotalUsers();
  }

  async get(username: string): Promise<UserRecord | undefined> {
    const { adapter } = await this.#accounts.$context;
    const row = await adapter.findOne<UserRow>({
      model: "user",
      where: [{ field: "username", value: normalizeUsername(username) }],
    });
    return row ? toUserRecord(row) : undefined;
  }

  /**
   * The first account is always an admin, so there's someone who can see every log.
   *
   * @param admin make this account an admin (the first account always is)
   * @param apps the apps they may open; leave it out for every app
   * @returns the new account
   * @throws UserError if the username is taken or invalid, or the password isn't allowed
   */
  add(username: string, password: string, admin = false, apps?: string[]): Promise<UserRecord> {
    return this.#changeInTurn(() => this.#addUser(username, password, admin, apps));
  }

  /**
   * Checks a username someone picked from an invite. They can't take a name that belonged to
   * someone else, because old logs and Kitchen accounts are found by name.
   *
   * @returns why they can't have it, or null if it's free
   */
  async getInvitedNameProblem(username: string): Promise<string | null> {
    const name = normalizeUsername(username);
    const isTaken = (await this.get(name)) || (await this.#findEmailOwner(getStandInEmail(name)));
    if (isTaken || RESERVED_USERNAMES.has(name) || (await this.#isFormerUsername(name)))
      return `"${name}" is taken. Pick another username.`;
    return getUsernameProblem(name);
  }

  /**
   * Adds someone who picked their own username from an invite.
   *
   * @param password null when they set up a passkey instead
   * @throws UserError if the username is taken, reserved or invalid, or the password isn't allowed
   */
  addInvited(username: string, password: string | null, apps: string[]): Promise<UserRecord> {
    return this.#changeInTurn(async () => {
      const nameProblem = await this.getInvitedNameProblem(username);
      if (nameProblem) throw new UserError(nameProblem);
      return this.#addUser(username, password, false, apps);
    });
  }

  async #addUser(username: string, password: string | null, admin: boolean, apps?: string[]): Promise<UserRecord> {
    const name = normalizeUsername(username);
    const problem = getUsernameProblem(name) ?? (password === null ? null : getPasswordProblem(password));
    if (problem) throw new UserError(problem);
    if (await this.get(name)) throw new UserError(`User "${name}" already exists.`);
    const email = getStandInEmail(name);
    const emailOwner = await this.#findEmailOwner(email);
    if (emailOwner) throw new UserError(`${emailOwner} has the address ${email}. Change that first.`);

    const { internalAdapter, password: passwords } = await this.#accounts.$context;
    const passwordHash = password === null ? null : await passwords.hash(password); // first, so nothing is saved if it fails
    const isAdmin = admin || (await this.count()) === 0;
    const { id } = await internalAdapter.createUser(
      { username: name, name, email, admin: isAdmin, apps: apps ?? null },
      { method: "admin" },
    );
    if (passwordHash !== null) await this.#savePassword(id, passwordHash);
    return (await this.get(name))!;
  }

  /**
   * Whether they have a password. Someone who only uses a passkey doesn't.
   */
  async hasPassword(username: string): Promise<boolean> {
    const user = await this.get(username);
    return user !== undefined && (await this.#findPassword(user.id));
  }

  async #findPassword(userId: string): Promise<boolean> {
    const accounts = await (await this.#accounts.$context).internalAdapter.findAccounts(userId);
    return accounts.some((account) => account.providerId === PASSWORD_PROVIDER);
  }

  async #savePassword(userId: string, passwordHash: string): Promise<void> {
    const { internalAdapter } = await this.#accounts.$context;
    if (await this.#findPassword(userId)) return internalAdapter.updatePassword(userId, passwordHash);
    await internalAdapter.linkAccount({
      userId,
      accountId: userId,
      providerId: PASSWORD_PROVIDER,
      password: passwordHash,
    });
  }

  /**
   * Sets a new password and signs the user out everywhere. Their passkeys keep working.
   *
   * @throws UserError if there's no such user or the password isn't allowed
   */
  async setPassword(username: string, password: string): Promise<void> {
    const problem = getPasswordProblem(password);
    if (problem) throw new UserError(problem);
    const { id } = await this.#getExisting(username);
    const { internalAdapter, password: passwords } = await this.#accounts.$context;
    await this.#savePassword(id, await passwords.hash(password));
    await internalAdapter.deleteUserSessions(id);
  }

  /**
   * Starts over with how someone signs in, like after they lost their phone: signs them out everywhere, and forgets
   * their password and every passkey.
   *
   * @param newPassword null when they're about to set up a new passkey instead
   * @returns the account's ID
   * @throws UserError if there's no such user or the password isn't allowed
   */
  async replaceSignIn(username: string, newPassword: string | null): Promise<string> {
    const problem = newPassword === null ? null : getPasswordProblem(newPassword);
    if (problem) throw new UserError(problem);
    const { id } = await this.#getExisting(username);
    const { adapter } = await this.#accounts.$context;
    await adapter.deleteMany({ model: "passkey", where: [{ field: "userId", value: id }] });
    if (newPassword !== null) {
      await this.setPassword(username, newPassword);
      return id;
    }
    const isTheirPassword = [
      { field: "userId", value: id },
      { field: "providerId", value: PASSWORD_PROVIDER },
    ];
    await adapter.deleteMany({ model: "account", where: isTheirPassword });
    await this.signOutEverywhere(username);
    return id;
  }

  /**
   * Signs the user out on every device.
   */
  async signOutEverywhere(username: string): Promise<void> {
    const { id } = await this.#getExisting(username);
    await (await this.#accounts.$context).internalAdapter.deleteUserSessions(id);
  }

  async setAdmin(username: string, admin: boolean): Promise<void> {
    await this.#updateUser(username, { admin });
  }

  /**
   * Sets which apps a user may open. Takes effect on their next click, without signing them out.
   *
   * @param apps app IDs, or null for every app, including ones added later
   */
  async setApps(username: string, apps: string[] | null): Promise<void> {
    await this.#updateUser(username, { apps });
  }

  /**
   * Sets a user's email address, or removes it.
   *
   * @throws UserError if it isn't an address, or someone else has it. Apps use the address to
   *   find an account, so two people can't share one.
   */
  async setEmail(username: string, email: string | undefined): Promise<void> {
    const name = normalizeUsername(username);
    const address = email?.trim().toLowerCase() ?? getStandInEmail(name);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new UserError(`"${address}" isn't an email address.`);
    await this.#changeInTurn(async () => {
      const owner = await this.#findEmailOwner(address);
      if (owner && owner !== name) throw new UserError(`${owner} already has the address ${address}.`);
      await this.#updateUser(name, { email: address });
    });
  }

  /**
   * Sets where jobs text someone. Works from the next text on.
   *
   * @param text a phone number or an iMessage email, or "" for no texts
   * @throws UserError if it isn't one of those
   */
  async setTextAddress(username: string, text: string): Promise<void> {
    const textAddress = text.trim() ? cleanTextAddress(text) : null;
    if (text.trim() && !textAddress) throw new UserError("That isn't a phone number. Write it like 207-555-0123.");
    await this.#updateUser(username, { textAddress });
  }

  /**
   * Deletes an account, which signs them out. Remembers the name so nobody invited later can
   * take it.
   */
  async remove(username: string): Promise<void> {
    const { id, username: name } = await this.#getExisting(username);
    await this.reserveUsername(name);
    await (await this.#accounts.$context).internalAdapter.deleteUser(id);
  }

  /**
   * Remembers a name that belonged to someone, so nobody invited later can take it.
   */
  async reserveUsername(username: string): Promise<void> {
    const name = normalizeUsername(username);
    await this.#changeInTurn(async () => {
      if (await this.#isFormerUsername(name)) return;
      await (await this.#accounts.$context).adapter.create({ model: "formerUsername", data: { username: name } });
    });
  }

  async #isFormerUsername(name: string): Promise<boolean> {
    const { adapter } = await this.#accounts.$context;
    return (await adapter.findOne({ model: "formerUsername", where: [{ field: "username", value: name }] })) !== null;
  }

  /**
   * @returns the username of whoever has this address, stand-ins included
   */
  async #findEmailOwner(email: string): Promise<string | undefined> {
    const { adapter } = await this.#accounts.$context;
    return (await adapter.findOne<UserRow>({ model: "user", where: [{ field: "email", value: email }] }))?.username;
  }

  async #getExisting(username: string): Promise<UserRecord> {
    const user = await this.get(username);
    if (!user) throw new UserError(`No user "${normalizeUsername(username)}".`);
    return user;
  }

  async #updateUser(
    username: string,
    changes: Partial<Pick<UserRow, "admin" | "apps" | "email" | "textAddress">>,
  ): Promise<void> {
    const { id } = await this.#getExisting(username);
    await (await this.#accounts.$context).internalAdapter.updateUser(id, changes);
  }

  /**
   * Runs one change at a time, for changes that first check a name or address is free. Two at
   * once could both find it free.
   */
  #changeInTurn<Result>(makeChange: () => Promise<Result>): Promise<Result> {
    const change = this.#lastChange.then(makeChange);
    this.#lastChange = change.catch(() => {}); // a failed change doesn't hold up the next one
    return change;
  }
}
