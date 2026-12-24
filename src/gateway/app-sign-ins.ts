import { randomBytes } from "node:crypto";

/**
 * How long a browser gets to go from home to the app. It takes a second or so.
 */
export const APP_SIGN_IN_MS = 60_000;

type AppSignIn = {
  appId: string;
  /**
   * the secret the app's gateway gave this browser, so a code only works in the browser that asked
   */
  state: string;
  sessionToken: string;
  /**
   * the page they wanted, like "/recipes"
   */
  path: string;
};

/**
 * Carries your login from home to an app with a name of its own, like kitchen.example.com. The login cookie could be
 * shared with the whole domain instead, but then every other site on it would get your login too.
 *
 * Home makes a one-time code, and the app's gateway trades it for the login and sets its own cookie.
 */
export class AppSignIns {
  #signIns = new Map<string, AppSignIn & { expiresAt: number }>();

  /**
   * @returns the one-time code
   */
  add(signIn: AppSignIn): string {
    for (const [code, { expiresAt }] of this.#signIns) if (expiresAt <= Date.now()) this.#signIns.delete(code);
    const code = randomBytes(32).toString("base64url");
    this.#signIns.set(code, { ...signIn, expiresAt: Date.now() + APP_SIGN_IN_MS });
    return code;
  }

  /**
   * Uses up a code.
   *
   * @returns the login and the page they wanted, or null if the code is for another app or browser, or too old
   */
  use(code: string, appId: string, state: string | undefined): AppSignIn | null {
    const signIn = this.#signIns.get(code);
    this.#signIns.delete(code);
    const isTheirs = signIn?.appId === appId && signIn.state === state && signIn.expiresAt > Date.now();
    return isTheirs ? signIn : null;
  }
}
