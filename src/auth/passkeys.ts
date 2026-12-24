import net from "node:net";
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";
import { isAPIError } from "better-auth/api";
import { RateLimiterMemory, RateLimiterRes } from "rate-limiter-flexible";
import { RequestError } from "../http/request-error.ts";
import type { AccountDatabase } from "./account-database.ts";
import { PASSKEY_COOKIE, REFUSED_BY_HOME } from "./passkey-plugin.ts";
import type { PasskeySetup, PasskeySetups } from "./passkey-setups.ts";
import { readCookie, SESSION_COOKIE } from "./session-cookie.ts";
import type { UserStore } from "./users.ts";

/**
 * How long after signing in you can still add a passkey. A passkey keeps working for good, so someone who picks up
 * a phone that's still signed in shouldn't be able to add their own.
 */
export const RECENT_SIGN_IN_MS = 24 * 60 * 60_000;

/**
 * Every sign-in saves a one-time question, so a stranger can't be allowed to ask for endless ones.
 */
const SIGN_INS_PER_ADDRESS = 60;
const SIGN_INS_WINDOW_SECONDS = 15 * 60;

/**
 * What the browser needs to ask for a passkey, and the cookie that belongs with it.
 */
export type PasskeyQuestion<Options> = { options: Options; cookie: string };

export type SavedPasskey = { id: string; name: string; createdAt: Date };

/**
 * Signing in with Face ID, Touch ID, or whatever else a device uses for passkeys. Each one takes two steps: the
 * server asks a one-time question, and the device answers it once it knows it's you. Better Auth checks the answers
 * (see ./passkey-plugin.ts).
 */
export class Passkeys {
  readonly origin: string;
  #accounts: AccountDatabase;
  #users: UserStore;
  #setups: PasskeySetups;
  #signIns = new RateLimiterMemory({ points: SIGN_INS_PER_ADDRESS, duration: SIGN_INS_WINDOW_SECONDS });

  /**
   * @param options.origin and options.setups are the same ones the account database got
   */
  constructor(options: { accounts: AccountDatabase; users: UserStore; setups: PasskeySetups; origin: string }) {
    this.origin = options.origin;
    this.#accounts = options.accounts;
    this.#users = options.users;
    this.#setups = options.setups;
  }

  /**
   * Whether passkeys work at the address someone is on. They don't at an IP address, or at another name than the
   * one they're for.
   *
   * @param host the request's Host header
   */
  workAt(host: string | undefined): boolean {
    const home = new URL(this.origin);
    return host?.toLowerCase() === home.host && net.isIP(home.hostname) === 0;
  }

  async startSignIn(address: string): Promise<PasskeyQuestion<PublicKeyCredentialRequestOptionsJSON>> {
    await this.#countSignIn(address);
    await this.#forgetOldQuestions();
    return readQuestion(
      await this.#accounts.api.generatePasskeyAuthenticationOptions({ headers: new Headers(), returnHeaders: true }),
    );
  }

  /**
   * @returns a session token, and whose passkey it was
   * @throws RequestError if it isn't a passkey for an account here
   */
  async finishSignIn(
    cookieHeader: string | undefined,
    answer: AuthenticationResponseJSON,
  ): Promise<{ token: string; username: string }> {
    return explainRefusal("That didn't sign you in. Try again, or ask an admin for a new link.", async () => {
      const { headers } = await this.#accounts.api.verifyPasskeyAuthentication({
        body: { response: answer },
        headers: buildHeaders(cookieHeader, [PASSKEY_COOKIE]),
        returnHeaders: true,
      });
      const token = readSetCookie(headers, SESSION_COOKIE);
      const session = await this.#accounts.api.getSession({
        headers: buildHeaders(`${SESSION_COOKIE}=${token}`, [SESSION_COOKIE]),
      });
      return { token, username: session?.user.username ?? "someone" };
    });
  }

  /**
   * Starts adding a passkey for someone who's signed in.
   *
   * @throws RequestError if they signed in too long ago
   */
  async startAdding(
    cookieHeader: string | undefined,
    username: string,
  ): Promise<PasskeyQuestion<PublicKeyCredentialCreationOptionsJSON>> {
    if (!(await this.signedInRecently(cookieHeader)))
      throw new RequestError("Sign in again first, so we know it's really you.", 403);
    await this.#forgetOldQuestions();
    return this.#askForNewPasskey(username, { headers: buildHeaders(cookieHeader, [SESSION_COOKIE]) });
  }

  /**
   * @param name what to call it in their list, like "iPhone"
   */
  async finishAdding(cookieHeader: string | undefined, answer: RegistrationResponseJSON, name: string): Promise<void> {
    await explainRefusal("That didn't work. Try again.", () =>
      this.#accounts.api.verifyPasskeyRegistration({
        body: { response: answer, name },
        headers: buildHeaders(cookieHeader, [SESSION_COOKIE, PASSKEY_COOKIE]),
      }),
    );
  }

  /**
   * Starts setting up a passkey for someone who isn't signed in. Check their invite or reset link first.
   */
  async startSetup(setup: PasskeySetup): Promise<PasskeyQuestion<PublicKeyCredentialCreationOptionsJSON>> {
    await this.#forgetOldQuestions();
    return this.#askForNewPasskey(setup.username, { headers: new Headers(), context: this.#setups.add(setup) });
  }

  /**
   * Checks and saves the new passkey, and signs them in.
   *
   * @returns a session token
   */
  async finishSetup(cookieHeader: string | undefined, answer: RegistrationResponseJSON, name: string): Promise<string> {
    return explainRefusal("That didn't work. Try again.", async () => {
      const { userId } = await this.#accounts.api.verifyPasskeyRegistration({
        body: { response: answer, name },
        // Without their session, so it's about the link and not about who this browser was signed in as.
        headers: buildHeaders(cookieHeader, [PASSKEY_COOKIE]),
      });
      const { headers } = await this.#accounts.api.startSessionFor({ body: { userId }, returnHeaders: true });
      return readSetCookie(headers, SESSION_COOKIE);
    });
  }

  /**
   * Someone's passkeys, oldest first.
   */
  async list(username: string): Promise<SavedPasskey[]> {
    const user = await this.#users.get(username);
    if (!user) return [];
    const { adapter } = await this.#accounts.$context;
    return adapter.findMany<SavedPasskey>({
      model: "passkey",
      where: [{ field: "userId", value: user.id }],
      sortBy: { field: "createdAt", direction: "asc" },
    });
  }

  /**
   * Removes one of someone's passkeys. Does nothing if it isn't theirs.
   *
   * @param canUsePassword whether they could still sign in with a password
   * @throws RequestError if they'd have no way to sign in anymore
   */
  async remove(username: string, id: string, canUsePassword: boolean): Promise<void> {
    const passkeys = await this.list(username);
    if (!passkeys.some((passkey) => passkey.id === id)) return;
    const hasOtherWay = passkeys.length > 1 || (canUsePassword && (await this.#users.hasPassword(username)));
    if (!hasOtherWay) throw new RequestError("That's your only way to sign in. Add another one first.");
    const { adapter } = await this.#accounts.$context;
    await adapter.delete({ model: "passkey", where: [{ field: "id", value: id }] });
  }

  async signedInRecently(cookieHeader: string | undefined): Promise<boolean> {
    const headers = buildHeaders(cookieHeader, [SESSION_COOKIE]);
    const session = await this.#accounts.api.getSession({ headers });
    return session !== null && Date.now() - session.session.createdAt.getTime() < RECENT_SIGN_IN_MS;
  }

  async #askForNewPasskey(
    username: string,
    { headers, context }: { headers: Headers; context?: string },
  ): Promise<PasskeyQuestion<PublicKeyCredentialCreationOptionsJSON>> {
    const { options, cookie } = readQuestion<PublicKeyCredentialCreationOptionsJSON>(
      await this.#accounts.api.generatePasskeyRegistrationOptions({
        headers,
        query: { name: username, ...(context ? { context } : {}) },
        returnHeaders: true,
      }),
    );
    // Devices show this name. Without it, some would show the stand-in email.
    return { options: { ...options, user: { ...options.user, displayName: username } }, cookie };
  }

  async #countSignIn(address: string): Promise<void> {
    try {
      await this.#signIns.consume(address);
    } catch (refusal) {
      if (!(refusal instanceof RateLimiterRes)) throw refusal;
      throw new RequestError(`Too many tries. Try again in ${Math.ceil(refusal.msBeforeNext / 60_000)} min.`, 429);
    }
  }

  /**
   * Clears out questions nobody answered in time. Better Auth only deletes the ones that get answered.
   */
  async #forgetOldQuestions(): Promise<void> {
    const { adapter } = await this.#accounts.$context;
    await adapter.deleteMany({
      model: "verification",
      where: [{ field: "expiresAt", operator: "lt", value: new Date() }],
    });
  }
}

/**
 * Better Auth takes a request's headers. It only gets the cookies it needs.
 */
function buildHeaders(cookieHeader: string | undefined, names: string[]): Headers {
  const cookies = names.flatMap((name) => {
    const value = readCookie(cookieHeader, name);
    return value ? [`${name}=${value}`] : [];
  });
  return new Headers(cookies.length > 0 ? { cookie: cookies.join("; ") } : {});
}

function readSetCookie(headers: Headers, name: string): string {
  const value = headers
    .getSetCookie()
    .map((cookie) => readCookie(cookie, name))
    .find(Boolean);
  if (!value) throw new Error(`Better Auth didn't send its ${name} cookie.`);
  return value;
}

function readQuestion<Options>({
  headers,
  response,
}: {
  headers: Headers;
  response: Options;
}): PasskeyQuestion<Options> {
  return { options: response, cookie: readSetCookie(headers, PASSKEY_COOKIE) };
}

/**
 * Turns Better Auth's refusals into something a person can read.
 *
 * @param message what to say, unless the refusal came from our own code and has its own message
 */
async function explainRefusal<Result>(message: string, check: () => Promise<Result>): Promise<Result> {
  try {
    return await check();
  } catch (error) {
    if (!isAPIError(error) || error.statusCode >= 500) throw error;
    const isOurs = error.body?.code === REFUSED_BY_HOME;
    console.warn(`[auth] passkey refused: ${error.message}`);
    throw new RequestError(isOurs ? error.message : message, isOurs ? error.statusCode : 400);
  }
}
