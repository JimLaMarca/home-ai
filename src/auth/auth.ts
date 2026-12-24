// Login for the web UI: who is this request, and can they log in. Better Auth checks the
// passwords and keeps the sessions (see ./account-database.ts).
//
// - Login is required when the server is open to the network, or as soon as any user account
//   exists. With no accounts and local-only, the UI is open, like before.
// - Wrong passwords are limited per IP address and per username, so one device can't guess
//   at everyone's account and many devices can't gang up on one account.

import { isAPIError } from "better-auth/api";
import type { AccountDatabase } from "./account-database.ts";
import { normalizeUsername } from "./account-rules.ts";
import { readCookie, SESSION_COOKIE } from "./session-cookie.ts";
import type { UserStore } from "./users.ts";

const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60_000;

/**
 * user is null when nobody is signed in, or when login isn't required (local-only, no accounts):
 * then everything is open. apps lists the apps this user may open; null means every app.
 */
export type Identity = { required: boolean; user: string | null; admin: boolean; apps: string[] | null };

const SIGNED_OUT: Identity = { required: true, user: null, admin: false, apps: [] };

export type LoginResult =
  { ok: true; token: string; user: string } | { ok: false; status: 401 | 429; error: string; retryAfterSec?: number };

/**
 * Better Auth takes a request's headers. It only gets the one cookie it needs.
 */
function buildSessionHeaders(token: string): Headers {
  return new Headers({ cookie: `${SESSION_COOKIE}=${token}` });
}

export class Auth {
  #accounts: AccountDatabase;
  #users: UserStore;
  #alwaysRequired: boolean;
  #failures = new Map<string, number[]>(); // "ip:1.2.3.4" or "user:jim" -> recent failure times

  constructor(options: { accounts: AccountDatabase; users: UserStore; alwaysRequired: boolean }) {
    this.#accounts = options.accounts;
    this.#users = options.users;
    this.#alwaysRequired = options.alwaysRequired;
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
    const session = token ? await this.#accounts.api.getSession({ headers: buildSessionHeaders(token) }) : null;
    if (!session?.user.username) return SIGNED_OUT;
    const { username, admin, apps } = session.user;
    return { required: true, user: username, admin, apps: apps ?? null };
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
    const now = Date.now();

    for (const key of keys) {
      const recent = this.#getRecentFailures(key, now);
      if (recent.length >= MAX_FAILURES) {
        const retryAfterSec = Math.ceil((recent[0]! + FAILURE_WINDOW_MS - now) / 1000);
        return {
          ok: false,
          status: 429,
          error: `Too many failed sign-ins. Try again in ${Math.ceil(retryAfterSec / 60)} min.`,
          retryAfterSec,
        };
      }
    }

    // Count it as wrong until we know better, so sending many guesses at once doesn't get around
    // the limit.
    for (const key of keys) this.#failures.set(key, [...this.#getRecentFailures(key, now), now]);
    const token = await this.#signIn(name, password);
    if (!token) return { ok: false, status: 401, error: "Wrong username or password." }; // never say which

    for (const key of keys) this.#failures.delete(key);
    return { ok: true, token, user: name };
  }

  /**
   * Signs in someone who just picked their password, so they don't have to type it all again.
   *
   * @returns a session token
   */
  async startSession(username: string, password: string): Promise<string> {
    const token = await this.#signIn(username, password);
    if (!token) throw new Error(`Couldn't sign in ${username} with their new password.`);
    return token;
  }

  /**
   * Ends the session in this cookie, if there is one.
   */
  async logout(cookieHeader: string | undefined): Promise<void> {
    const token = readCookie(cookieHeader, SESSION_COOKIE);
    if (token) await this.#accounts.api.signOut({ headers: buildSessionHeaders(token) });
  }

  /**
   * Ends every session this user has, on every device.
   */
  async logoutEverywhere(username: string): Promise<void> {
    await this.#users.signOutEverywhere(username);
  }

  /**
   * Has Better Auth check a password and start a session. A username that doesn't exist takes as
   * long as a wrong password, so the timing doesn't say who has an account.
   *
   * @returns a session token, or null if the username or password is wrong
   */
  async #signIn(username: string, password: string): Promise<string | null> {
    try {
      const { headers } = await this.#accounts.api.signInUsername({
        body: { username, password },
        returnHeaders: true,
      });
      const token = headers
        .getSetCookie()
        .map((cookie) => readCookie(cookie, SESSION_COOKIE))
        .find(Boolean);
      if (!token) throw new Error("Better Auth didn't start a session.");
      return token;
    } catch (error) {
      if (isAPIError(error) && error.statusCode < 500) return null;
      throw error;
    }
  }

  #getRecentFailures(key: string, now: number): number[] {
    return (this.#failures.get(key) ?? []).filter((failureTime) => failureTime > now - FAILURE_WINDOW_MS);
  }
}
