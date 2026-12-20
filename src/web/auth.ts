// Password login for the web UI.
//
// - The password comes from HOME_AI_PASSWORD. If it isn't set, login is off, which the server
//   only allows when it listens on this machine alone (see server.ts).
// - Logging in gives the browser a random session token in an HttpOnly cookie: page scripts
//   can't read it, and SameSite=Strict means other sites can't make your browser send it.
// - Passwords are compared in constant time, so response timing reveals nothing about them.
// - Each IP address gets 5 wrong tries per 15 minutes, then has to wait.
// - Sessions live in memory: restarting the server signs everyone out.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "home_ai_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60_000; // 30 days
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60_000;

export type LoginResult =
  | { ok: true; token: string }
  | { ok: false; status: 401 | 429; error: string; retryAfterSec?: number };

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest();

export class Auth {
  readonly required: boolean;
  #passwordHash: Buffer | null;
  #sessions = new Map<string, number>(); // token -> expiry time
  #failures = new Map<string, number[]>(); // ip -> times of recent wrong tries
  #now: () => number;

  constructor(password: string | undefined, now: () => number = Date.now) {
    this.required = Boolean(password);
    this.#passwordHash = password ? sha256(password) : null;
    this.#now = now;
  }

  /** True if login is off, or the request carries a valid session cookie. */
  isAuthenticated(cookieHeader: string | undefined): boolean {
    if (!this.required) return true;
    const token = readCookie(cookieHeader, SESSION_COOKIE);
    if (!token) return false;
    const expires = this.#sessions.get(token);
    if (expires === undefined) return false;
    if (expires < this.#now()) {
      this.#sessions.delete(token);
      return false;
    }
    return true;
  }

  attemptLogin(ip: string, password: string): LoginResult {
    if (!this.#passwordHash) return { ok: false, status: 401, error: "Login is not enabled." };

    const now = this.#now();
    const recent = (this.#failures.get(ip) ?? []).filter((t) => t > now - FAILURE_WINDOW_MS);
    if (recent.length >= MAX_FAILURES) {
      const retryAfterSec = Math.ceil((recent[0]! + FAILURE_WINDOW_MS - now) / 1000);
      return { ok: false, status: 429, error: `Too many wrong passwords. Try again in ${retryAfterSec}s.`, retryAfterSec };
    }

    // Hashing both sides first gives equal-length buffers, which timingSafeEqual needs.
    if (!timingSafeEqual(sha256(password), this.#passwordHash)) {
      recent.push(now);
      this.#failures.set(ip, recent);
      return { ok: false, status: 401, error: "Wrong password." };
    }

    this.#failures.delete(ip);
    this.#pruneSessions(now);
    const token = randomBytes(32).toString("base64url");
    this.#sessions.set(token, now + SESSION_TTL_MS);
    return { ok: true, token };
  }

  logout(cookieHeader: string | undefined): void {
    const token = readCookie(cookieHeader, SESSION_COOKIE);
    if (token) this.#sessions.delete(token);
  }

  #pruneSessions(now: number): void {
    for (const [token, expires] of this.#sessions) if (expires < now) this.#sessions.delete(token);
  }
}

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_MS / 1000}`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}
