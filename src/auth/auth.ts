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

import { normalizeUsername } from "./account-rules.ts";
import { hashPassword, verifyPassword } from "./passwords.ts";
import type { SessionStore } from "./sessions.ts";
import type { UserStore } from "./users.ts";

export const SESSION_COOKIE = "home_ai_session";
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60_000;

/**
 * user is null when nobody is signed in, or when login isn't required (local-only, no accounts):
 * then everything is open. apps lists the apps this user may open; null means every app.
 */
export type Identity = { required: boolean; user: string | null; admin: boolean; apps: string[] | null };

const SIGNED_OUT: Identity = { required: true, user: null, admin: false, apps: [] };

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

  constructor(options: { users: UserStore; sessions: SessionStore; alwaysRequired: boolean; now?: () => number }) {
    this.#users = options.users;
    this.#sessions = options.sessions;
    this.#alwaysRequired = options.alwaysRequired;
    this.#now = options.now ?? Date.now;
    this.#dummyHash = hashPassword("not a real password, only used to even out timing");
  }

  /**
   * Login is required on the network, or once any account exists.
   */
  async required(): Promise<boolean> {
    return this.#alwaysRequired || (await this.#users.count()) > 0;
  }

  /**
   * Who sent this request.
   *
   * @param cookieHeader the request's Cookie header
   * @returns whether login is required, and who's signed in (user is null if nobody is)
   */
  async identify(cookieHeader: string | undefined): Promise<Identity> {
    if (!(await this.required())) return { required: false, user: null, admin: true, apps: null };
    const token = readCookie(cookieHeader, SESSION_COOKIE);
    const session = token ? this.#sessions.get(token) : undefined;
    if (!session) return SIGNED_OUT;
    const user = await this.#users.get(session.username);
    if (!user || session.createdAt < user.sessionsValidAfter) {
      this.#sessions.delete(token!);
      return SIGNED_OUT;
    }
    return { required: true, user: user.username, admin: user.admin, apps: user.apps ?? null };
  }

  /**
   * Checks a username and password, with the lockout rules.
   *
   * @param ip the address the attempt came from, for the per-device lockout
   * @returns a session token on success, or the status and message to send back
   */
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

  /**
   * Signs in someone whose account was just made, so they don't have to type it all again.
   *
   * @returns a session token
   */
  startSession(username: string): string {
    return this.#sessions.create(username);
  }

  /**
   * Ends the session in this cookie, if there is one.
   */
  logout(cookieHeader: string | undefined): void {
    const token = readCookie(cookieHeader, SESSION_COOKIE);
    if (token) this.#sessions.delete(token);
  }

  /**
   * Ends every session this user has, on every device.
   */
  async logoutEverywhere(username: string): Promise<void> {
    this.#sessions.deleteForUser(username);
    await this.#users.signOutEverywhere(username);
  }

  #recentFailures(key: string, now: number): number[] {
    return (this.#failures.get(key) ?? []).filter((failureTime) => failureTime > now - FAILURE_WINDOW_MS);
  }
}

/**
 * Secure: only send the cookie over HTTPS. Set it whenever the server runs HTTPS.
 *
 * @param token the session token, or "" to clear the cookie
 * @param secure true over HTTPS, so the browser only sends it over HTTPS
 * @param maxAgeSec how long the browser keeps it; 0 deletes it
 * @returns the Set-Cookie header value
 */
export function buildSessionCookie(token: string, secure: boolean, maxAgeSec: number): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

export function buildClearedSessionCookie(secure: boolean): string {
  return buildSessionCookie("", secure, 0);
}

/**
 * Finds one cookie's value in a request's Cookie header.
 *
 * @param header the request's Cookie header
 * @param name the cookie to find
 * @returns its value, or undefined if it isn't there
 */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const equalsIndex = part.indexOf("=");
    if (equalsIndex > 0 && part.slice(0, equalsIndex).trim() === name) {
      return part.slice(equalsIndex + 1).trim() || undefined;
    }
  }
  return undefined;
}
