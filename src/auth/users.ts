// User accounts, stored in data/users.json (readable only by your user account on this
// machine). Managed on the admin page, or with `npm run user` (scripts/user.ts).
//
// The server re-reads the file when it changes, so adding a user, changing a password or
// signing someone out from the command line takes effect immediately, without a restart.
//
// sessionsValidAfter: sessions created before this time are rejected. Changing a password or
// running `npm run user -- signout <name>` moves it to now, signing that user out everywhere.

import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { getPasswordProblem, getUsernameProblem, normalizeUsername } from "./account-rules.ts";
import { hashPassword } from "./passwords.ts";

export type UserRecord = {
  username: string;
  passwordHash: string;
  admin: boolean; // admins see every user's run logs, plus the terminal chat's
  createdAt: string; // ISO time
  sessionsValidAfter: number; // epoch ms
  email?: string; // given to apps with their own accounts; missing means a stand-in address
  apps?: string[]; // apps this user may open; missing (older accounts) means every app
};

type UsersFile = {
  version: 1;
  users: UserRecord[];
  formerUsernames?: string[]; // names of removed accounts, which invited people can't take
};

// Accounts in Kitchen that aren't people: its built-in admin, and the AI's own account. Kitchen
// finds your account by name, so an invited person with one of these names could end up in it.
const RESERVED_USERNAMES = new Set(["admin", "changeme", "home-ai"]);

export class UserError extends Error {}

export class UserStore {
  readonly file: string;
  #cache: { mtimeMs: number; contents: UsersFile } | null = null;
  #lastChange: Promise<unknown> = Promise.resolve();
  #now: () => number;

  constructor(file: string, now: () => number = Date.now) {
    this.file = file;
    this.#now = now;
  }

  async list(): Promise<UserRecord[]> {
    return (await this.#readFile()).users;
  }

  async count(): Promise<number> {
    return (await this.list()).length;
  }

  async get(username: string): Promise<UserRecord | undefined> {
    const name = normalizeUsername(username);
    return (await this.list()).find((user) => user.username === name);
  }

  /**
   * The first account is always an admin, so there's someone who can see every log.
   *
   * @param admin make this account an admin (the first account always is)
   * @param apps the apps they may open; leave it out for every app
   * @returns the new account
   * @throws UserError if the username is taken or invalid, or the password is too weak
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
    const { users, formerUsernames = [] } = await this.#readFile();
    const isTaken = users.some((user) => user.username === name || user.email === `${name}@home.local`);
    if (isTaken || RESERVED_USERNAMES.has(name) || formerUsernames.includes(name)) return `"${name}" is taken. Pick another username.`;
    return getUsernameProblem(name);
  }

  /**
   * Adds someone who picked their own username from an invite.
   *
   * @throws UserError if the username is taken, reserved or invalid, or the password is too weak
   */
  addInvited(username: string, password: string, apps: string[]): Promise<UserRecord> {
    return this.#changeInTurn(async () => {
      const nameProblem = await this.getInvitedNameProblem(username);
      if (nameProblem) throw new UserError(nameProblem);
      return this.#addUser(username, password, false, apps);
    });
  }

  async #addUser(username: string, password: string, admin: boolean, apps?: string[]): Promise<UserRecord> {
    const name = normalizeUsername(username);
    const nameProblem = getUsernameProblem(name);
    if (nameProblem) throw new UserError(nameProblem);
    if (await this.get(name)) throw new UserError(`User "${name}" already exists.`);
    const problem = getPasswordProblem(password);
    if (problem) throw new UserError(problem);

    const user: UserRecord = {
      username: name,
      passwordHash: await hashPassword(password),
      admin: admin || (await this.count()) === 0,
      createdAt: new Date(this.#now()).toISOString(),
      sessionsValidAfter: this.#now(),
      ...(apps ? { apps } : {}),
    };
    await this.#saveUsers([...(await this.list()), user]);
    return user;
  }

  /**
   * Sets a new password and signs the user out everywhere.
   *
   * @throws UserError if there's no such user or the password is too weak
   */
  async setPassword(username: string, password: string): Promise<void> {
    const problem = getPasswordProblem(password);
    if (problem) throw new UserError(problem);
    const passwordHash = await hashPassword(password);
    await this.#updateUser(username, (user) => ({ ...user, passwordHash, sessionsValidAfter: this.#now() }));
  }

  /**
   * Signs the user out on every device.
   */
  async signOutEverywhere(username: string): Promise<void> {
    await this.#updateUser(username, (user) => ({ ...user, sessionsValidAfter: this.#now() }));
  }

  async setAdmin(username: string, admin: boolean): Promise<void> {
    await this.#updateUser(username, (user) => ({ ...user, admin }));
  }

  /**
   * Sets which apps a user may open. Takes effect on their next click, without signing them out.
   *
   * @param apps app IDs, or null for every app, including ones added later
   */
  async setApps(username: string, apps: string[] | null): Promise<void> {
    await this.#updateUser(username, ({ apps: _oldApps, ...user }) => (apps ? { ...user, apps } : user));
  }

  /**
   * Sets a user's email address, or removes it.
   *
   * @throws UserError if it isn't an address, or someone else has it. Apps use the address to
   *   find an account, so two people can't share one.
   */
  async setEmail(username: string, email: string | undefined): Promise<void> {
    const address = email?.trim().toLowerCase();
    if (address !== undefined) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new UserError(`"${address}" isn't an email address.`);
      const owner = (await this.list()).find((user) => user.email === address);
      if (owner && owner.username !== normalizeUsername(username)) throw new UserError(`${owner.username} already has that address.`);
    }
    await this.#updateUser(username, ({ email: _oldEmail, ...user }) => (address ? { ...user, email: address } : user));
  }

  /**
   * Deletes an account, which signs them out. Remembers the name so nobody invited later can
   * take it.
   */
  async remove(username: string): Promise<void> {
    const name = normalizeUsername(username);
    await this.#changeInTurn(async () => {
      const { users, formerUsernames = [] } = await this.#readFile();
      if (!users.some((user) => user.username === name)) throw new UserError(`No user "${name}".`);
      await this.#saveUsers(
        users.filter((user) => user.username !== name),
        [...new Set([...formerUsernames, name])],
      );
    });
  }

  async #updateUser(username: string, makeChange: (user: UserRecord) => UserRecord): Promise<void> {
    const name = normalizeUsername(username);
    await this.#changeInTurn(async () => {
      const users = await this.list();
      const index = users.findIndex((user) => user.username === name);
      if (index === -1) throw new UserError(`No user "${name}".`);
      const updatedUsers = [...users];
      updatedUsers[index] = makeChange(users[index]!);
      await this.#saveUsers(updatedUsers);
    });
  }

  /**
   * Runs one change at a time. Two at once would both start from the same list, and the second
   * one saved would undo the first.
   */
  #changeInTurn<Result>(makeChange: () => Promise<Result>): Promise<Result> {
    const change = this.#lastChange.then(makeChange);
    this.#lastChange = change.catch(() => {}); // a failed change doesn't hold up the next one
    return change;
  }

  /**
   * What's in users.json. Only re-reads it when it has changed.
   */
  async #readFile(): Promise<UsersFile> {
    let info;
    try {
      info = await stat(this.file);
    } catch {
      return { version: 1, users: [] }; // no file yet: no users
    }
    if (this.#cache?.mtimeMs !== info.mtimeMs) {
      const contents = JSON.parse(await readFile(this.file, "utf8")) as UsersFile;
      this.#cache = { mtimeMs: info.mtimeMs, contents: { ...contents, users: contents.users ?? [] } };
    }
    return this.#cache.contents;
  }

  // Write a temp file, then rename it over the old one, so a crash mid-write can never leave a
  // half-written users.json. Mode 0600: only your user account can read it.
  async #saveUsers(users: UserRecord[], formerUsernames?: string[]): Promise<void> {
    const contents: UsersFile = { ...(await this.#readFile()), users, ...(formerUsernames ? { formerUsernames } : {}) };
    await mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(contents, null, 2) + "\n", { mode: 0o600 });
    await rename(tmp, this.file);
    this.#cache = null;
  }
}
