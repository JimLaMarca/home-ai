// Links that work once: invites (data/invites.json) and password resets (data/password-resets.json).
//
// Only a hash of each link's secret is saved, so someone who reads the file can't use what they
// find there to make an account or change a password.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

const DAY_MS = 24 * 60 * 60_000;
export const INVITE_TTL_MS = 7 * DAY_MS;
export const PASSWORD_RESET_TTL_MS = DAY_MS;

export type LinkRecord<Details> = Details & {
  id: string;
  tokenHash: string;
  createdBy: string;
  expiresAt: number; // epoch ms
};

/**
 * What an invite is for. The note says who it's for, so the admin can tell them apart.
 */
export type InviteLink = LinkRecord<{ note: string; apps: string[] }>;

/**
 * Whose password it changes. It has the account's ID because a removed account's username can be
 * used again, and an old link shouldn't work on the new account.
 */
export type PasswordResetLink = LinkRecord<{ userId: string; username: string }>;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Keeps one kind of link.
 */
export class LinkStore<Link extends LinkRecord<object>> {
  readonly file: string;
  #links: Link[] = [];
  #beingUsed = new Set<string>(); // link IDs
  #lifetimeMs: number;
  #now: () => number;

  /**
   * @param lifetimeMs how long a new link works
   */
  constructor(file: string, lifetimeMs: number, now: () => number = Date.now) {
    this.file = file;
    this.#lifetimeMs = lifetimeMs;
    this.#now = now;
    try {
      this.#links = JSON.parse(readFileSync(file, "utf8")) as Link[];
    } catch {
      // no file yet, or unreadable: start with no links
    }
  }

  /**
   * Every link that can still be used.
   */
  list(): Link[] {
    return this.#links.filter((link) => link.expiresAt > this.#now());
  }

  /**
   * Makes a link that works once.
   *
   * @returns the saved link, and the secret that goes in its address. The secret can't be looked up again.
   */
  create(details: Omit<Link, "id" | "tokenHash" | "expiresAt">): { link: Link; token: string } {
    const token = randomBytes(32).toString("base64url");
    const link = {
      ...details,
      id: randomUUID(),
      tokenHash: hashToken(token),
      expiresAt: this.#now() + this.#lifetimeMs,
    } as Link;
    this.#save([...this.list(), link]);
    return { link, token };
  }

  find(token: string): Link | undefined {
    const tokenHash = hashToken(token);
    return this.list().find((link) => link.tokenHash === tokenHash);
  }

  /**
   * Uses up a link. If its work fails, like when an invited username is taken, the link still
   * works so they can try again.
   *
   * @param doWork what the link is for, like making the account
   * @returns what doWork returned, or null if someone is using the same link right now
   */
  async use<Result>(link: Link, doWork: () => Promise<Result>): Promise<Result | null> {
    if (this.#beingUsed.has(link.id) || !this.list().some(({ id }) => id === link.id)) return null;
    this.#beingUsed.add(link.id);
    try {
      const result = await doWork();
      this.cancel(link.id);
      return result;
    } finally {
      this.#beingUsed.delete(link.id);
    }
  }

  /**
   * @returns false if there was no such link
   */
  cancel(id: string): boolean {
    const remaining = this.list().filter((link) => link.id !== id);
    const wasFound = remaining.length < this.list().length;
    if (wasFound) this.#save(remaining);
    return wasFound;
  }

  // Small file, rare writes, so a synchronous atomic write is fine. Only your account can read it.
  #save(links: Link[]): void {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temporaryFile = `${this.file}.${process.pid}.tmp`;
    writeFileSync(temporaryFile, `${JSON.stringify(links, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporaryFile, this.file);
    this.#links = links;
  }
}
