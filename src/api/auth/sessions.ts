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

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export class SessionStore {
  readonly file: string;
  #sessions = new Map<string, SessionRecord>(); // token hash -> session
  #now: () => number;

  constructor(file: string, now: () => number = Date.now) {
    this.file = file;
    this.#now = now;
    try {
      const saved = JSON.parse(readFileSync(file, "utf8")) as Record<string, SessionRecord>;
      for (const [hash, s] of Object.entries(saved)) this.#sessions.set(hash, s);
      this.#prune();
    } catch {
      // no file yet, or unreadable: start with no sessions
    }
  }

  /** Starts a session and returns the token to give the browser. */
  create(username: string): string {
    const token = randomBytes(32).toString("base64url");
    const now = this.#now();
    this.#prune();
    this.#sessions.set(hashToken(token), { username, createdAt: now, expiresAt: now + SESSION_TTL_MS });
    this.#save();
    return token;
  }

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
    if (this.#sessions.delete(hashToken(token))) this.#save();
  }

  deleteForUser(username: string): void {
    let changed = false;
    for (const [hash, s] of this.#sessions) {
      if (s.username === username) changed = this.#sessions.delete(hash) || changed;
    }
    if (changed) this.#save();
  }

  #prune(): void {
    const now = this.#now();
    for (const [hash, s] of this.#sessions) if (s.expiresAt < now) this.#sessions.delete(hash);
  }

  // Small file, rare writes (logins and logouts), so a synchronous atomic write is fine.
  #save(): void {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.#sessions)) + "\n", { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}
