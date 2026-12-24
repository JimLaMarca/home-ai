import { isAPIError } from "better-auth/api";
import type { AccountDatabase } from "./account-database.ts";
import { MAX_PASSWORD_LENGTH, normalizeUsername } from "./account-rules.ts";
import { readCookie, SESSION_COOKIE } from "./session-cookie.ts";
import { SignInLimits } from "./sign-in-limits.ts";
import type { UserStore } from "./users.ts";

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

/**
 * Who a request is from, and signing in and out. Better Auth checks the passwords and keeps the sessions (see
 * ./account-database.ts).
 */
export class Auth {
  #accounts: AccountDatabase;
  #users: UserStore;
  #alwaysRequired: boolean;
  #limits = new SignInLimits();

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
   * @param ip the address the attempt came from, which wrong tries are counted by
   * @returns a session token on success, or the status and message to send back
   */
  async login(ip: string, username: string, password: string): Promise<LoginResult> {
    const name = normalizeUsername(username);
    const retryAfterSec = await this.#limits.countTry(ip, name);
    if (retryAfterSec !== null) {
      const error = `Too many failed sign-ins. Try again in ${Math.ceil(retryAfterSec / 60)} min.`;
      return { ok: false, status: 429, error, retryAfterSec };
    }

    const token = (await this.#users.hasPassword(name))
      ? await this.#signIn(name, password)
      : await this.#pretendToSignIn(password);
    if (!token) return { ok: false, status: 401, error: "Wrong username or password." }; // never say which

    await this.#limits.forgetTry(ip, name);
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
   * Takes as long as a wrong password, for a username that doesn't exist or only has a passkey. So the timing doesn't
   * say who has an account.
   */
  async #pretendToSignIn(password: string): Promise<null> {
    const { password: passwords } = await this.#accounts.$context;
    await passwords.hash(password.slice(0, MAX_PASSWORD_LENGTH));
    return null;
  }

  /**
   * Has Better Auth check a password and start a session.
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
}
