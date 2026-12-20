// Login sessions, kept in data/sessions.json so they survive server restarts.
//
// The browser holds a random token. We store only a SHA-256 hash of it, so someone who reads
// sessions.json can't use what they find there to log in. Only the server process writes this
// file (the `npm run user` command signs people out through users.json instead).

import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000; // 30 days

export type SessionRecord = { username: string; createdAt: number; expiresAt: number };

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class SessionStore {
  readonly file: string;
  #sessions = new Map<string, SessionRecord>(); // token hash -> session
  #now: () => number;

  constructor(file: string, now: () => number = Date.now) {
    this.file = file;
    this.#now = now;
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as Record<string, SessionRecord>;
      for (const [hash, session] of Object.entries(saved)) this.#sessions.set(hash, session);
      this.#removeExpired();
    } catch {
      // no file yet, or unreadable: start with no sessions
    }
  }

  /**
   * Starts a session for a user.
   *
   * @returns the token to put in the browser's cookie (only its hash is saved)
   */
  create(username: string): string {
    const token = randomBytes(32).toString("base64url");
    const now = this.#now();
    this.#removeExpired();
    this.#sessions.set(hashToken(token), { username, createdAt: now, expiresAt: now + SESSION_TTL_MS });
    this.#saveToFile();
    return token;
  }

  /**
   * @returns the session for this token, or undefined if there isn't one or it expired
   */
  get(token: string): SessionRecord | undefined {
    const session = this.#sessions.get(hashToken(token));
    if (!session) return undefined;
    if (session.expiresAt < this.#now()) {
      this.delete(token);
      return undefined;
    }
    return session;
  }

  delete(token: string): void {
    if (this.#sessions.delete(hashToken(token))) this.#saveToFile();
  }

  deleteForUser(username: string): void {
    let changed = false;
    for (const [hash, session] of this.#sessions) {
      if (session.username === username) changed = this.#sessions.delete(hash) || changed;
    }
    if (changed) this.#saveToFile();
  }

  #removeExpired(): void {
    const now = this.#now();
    for (const [hash, session] of this.#sessions) {
      if (session.expiresAt < now) this.#sessions.delete(hash);
    }
  }

  // Small file, rare writes (logins and logouts), so a synchronous atomic write is fine.
  #saveToFile(): void {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.#sessions)) + "\n", { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}
