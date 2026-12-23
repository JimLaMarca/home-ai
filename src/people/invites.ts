// Invites that haven't been used yet, kept in data/invites.json.
//
// Like login sessions, only a hash of each link's secret is saved, so someone who reads the file
// can't use what they find there to make an account.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60_000; // 7 days

export type InviteRecord = {
  id: string;
  tokenHash: string;
  note: string; // who it's for, so the admin can tell them apart
  apps: string[];
  createdBy: string;
  expiresAt: number; // epoch ms
};

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class InviteStore {
  readonly file: string;
  #invites: InviteRecord[] = [];
  #beingUsed = new Set<string>(); // invite IDs
  #now: () => number;

  constructor(file: string, now: () => number = Date.now) {
    this.file = file;
    this.#now = now;
    try {
      this.#invites = JSON.parse(readFileSync(file, "utf8")) as InviteRecord[];
    } catch {
      // no file yet, or unreadable: start with no invites
    }
  }

  /**
   * Every invite that can still be used.
   */
  list(): InviteRecord[] {
    return this.#invites.filter((invite) => invite.expiresAt > this.#now());
  }

  /**
   * Makes an invite that works once, for a week.
   *
   * @returns the invite, and the secret for its link. The secret can't be looked up again.
   */
  create(details: { note: string; apps: string[]; createdBy: string }): { invite: InviteRecord; token: string } {
    const token = randomBytes(32).toString("base64url");
    const invite = { id: randomUUID(), tokenHash: hashToken(token), ...details, expiresAt: this.#now() + INVITE_TTL_MS };
    this.#save([...this.list(), invite]);
    return { invite, token };
  }

  find(token: string): InviteRecord | undefined {
    const tokenHash = hashToken(token);
    return this.list().find((invite) => invite.tokenHash === tokenHash);
  }

  /**
   * Uses up an invite. If making the account fails, like when the username is taken, the invite
   * still works so they can try again.
   *
   * @param makeAccount makes the account
   * @returns what makeAccount returned, or null if someone is using the same invite right now
   */
  async use<Result>(invite: InviteRecord, makeAccount: () => Promise<Result>): Promise<Result | null> {
    if (this.#beingUsed.has(invite.id) || !this.list().some(({ id }) => id === invite.id)) return null;
    this.#beingUsed.add(invite.id);
    try {
      const result = await makeAccount();
      this.cancel(invite.id);
      return result;
    } finally {
      this.#beingUsed.delete(invite.id);
    }
  }

  /**
   * @returns false if there was no such invite
   */
  cancel(id: string): boolean {
    const remaining = this.list().filter((invite) => invite.id !== id);
    const wasFound = remaining.length < this.list().length;
    if (wasFound) this.#save(remaining);
    return wasFound;
  }

  // Small file, rare writes, so a synchronous atomic write is fine. Only your account can read it.
  #save(invites: InviteRecord[]): void {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temporaryFile = `${this.file}.${process.pid}.tmp`;
    writeFileSync(temporaryFile, JSON.stringify(invites, null, 2) + "\n", { mode: 0o600 });
    renameSync(temporaryFile, this.file);
    this.#invites = invites;
  }
}
