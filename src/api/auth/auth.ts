// Login for the web UI: who is this request, and can they log in.
//
// - Login is required when the server is open to the network, or as soon as any user account
//   exists. With no accounts and local-only, the UI is open, like before.
// - A session is valid if it exists, hasn't expired, its user still exists, and it was created
//   after the user's sessionsValidAfter (password changes and sign-out-everywhere bump that).
// - Wrong passwords are limited per IP address and per username, so one device can't guess
//   at everyone's account and many devices can't gang up on one account.
// - A login for a username that doesn't exist still runs the slow password check against a
//   dummy hash, so response timing can't reveal which usernames exist.

import { hashPassword, verifyPassword } from "./passwords.ts";
import type { SessionStore } from "./sessions.ts";
import { normalizeUsername, type UserStore } from "./users.ts";

export const SESSION_COOKIE = "home_ai_session";
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60_000;

/** user is null when login isn't required (local-only, no accounts): then everything is open. */
export type Identity = { required: boolean; user: string | null; admin: boolean };

export type LoginResult =
  | { ok: true; token: string; user: string }
  | { ok: false; status: 401 | 429; error: string; retryAfterSec?: number };

export class Auth {
  #users: UserStore;
  #sessions: SessionStore;
  #alwaysRequired: boolean;
  #failures = new Map<string, number[]>(); // "ip:1.2.3.4" or "user:jim" -> recent failure times
  #dummyHash: Promise<string>;
  #now: () => number;

  constructor(opts: { users: UserStore; sessions: SessionStore; alwaysRequired: boolean; now?: () => number }) {
    this.#users = opts.users;
    this.#sessions = opts.sessions;
    this.#alwaysRequired = opts.alwaysRequired;
    this.#now = opts.now ?? Date.now;
    this.#dummyHash = hashPassword("not a real password, only used to even out timing");
  }

  async required(): Promise<boolean> {
    return this.#alwaysRequired || (await this.#users.count()) > 0;
  }

  /** Who sent this request. */
  async identify(cookieHeader: string | undefined): Promise<Identity> {
    if (!(await this.required())) return { required: false, user: null, admin: true };
    const token = readCookie(cookieHeader, SESSION_COOKIE);
    const session = token ? this.#sessions.get(token) : undefined;
    if (!session) return { required: true, user: null, admin: false };
    const user = await this.#users.get(session.username);
    if (!user || session.createdAt < user.sessionsValidAfter) {
      this.#sessions.delete(token!);
      return { required: true, user: null, admin: false };
    }
    return { required: true, user: user.username, admin: user.admin };
  }

  async login(ip: string, username: string, password: string): Promise<LoginResult> {
    const name = normalizeUsername(username);
    const keys = [`ip:${ip}`, `user:${name}`];
    const now = this.#now();

    for (const key of keys) {
      const recent = this.#recentFailures(key, now);
      if (recent.length >= MAX_FAILURES) {
        const retryAfterSec = Math.ceil((recent[0]! + FAILURE_WINDOW_MS - now) / 1000);
        return { ok: false, status: 429, error: `Too many failed sign-ins. Try again in ${Math.ceil(retryAfterSec / 60)} min.`, retryAfterSec };
      }
    }

    const user = await this.#users.get(name);
    const valid = await verifyPassword(password, user?.passwordHash ?? (await this.#dummyHash));
    if (!user || !valid) {
      for (const key of keys) this.#failures.set(key, [...this.#recentFailures(key, now), now]);
      return { ok: false, status: 401, error: "Wrong username or password." }; // never say which
    }

    for (const key of keys) this.#failures.delete(key);
    return { ok: true, token: this.#sessions.create(user.username), user: user.username };
  }

  logout(cookieHeader: string | undefined): void {
    const token = readCookie(cookieHeader, SESSION_COOKIE);
    if (token) this.#sessions.delete(token);
  }

  async logoutEverywhere(username: string): Promise<void> {
    this.#sessions.deleteForUser(username);
    await this.#users.signOutEverywhere(username);
  }

  #recentFailures(key: string, now: number): number[] {
    return (this.#failures.get(key) ?? []).filter((t) => t > now - FAILURE_WINDOW_MS);
  }
}

/** Secure: only send the cookie over HTTPS. Set it whenever the server runs HTTPS. */
export function sessionCookie(token: string, secure: boolean, maxAgeSec: number): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

export function clearedSessionCookie(secure: boolean): string {
  return sessionCookie("", secure, 0);
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim() || undefined;
  }
  return undefined;
}
