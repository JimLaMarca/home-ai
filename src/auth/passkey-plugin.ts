import { randomUUID } from "node:crypto";
import { passkey } from "@better-auth/passkey";
import { APIError } from "better-auth/api";
import { RequestError } from "../http/request-error.ts";
import type { PasskeySetups } from "./passkey-setups.ts";

/**
 * Holds the one-time question that a passkey has to answer. The name starts with home_ai_, so the gateway keeps it
 * away from the apps.
 */
export const PASSKEY_COOKIE = "home_ai_passkey";

/**
 * Marks a refusal that has a message for the person. Better Auth's own messages are too technical to show.
 */
export const REFUSED_BY_HOME = "REFUSED_BY_HOME";

export type PasskeyPluginOptions = {
  /**
   * The one address passkeys are for, like "https://home.example.com". A passkey never works at another name, which
   * is why it can't be used on a fake copy of the login page.
   */
  origin: string;
  setups: PasskeySetups;
};

/**
 * Better Auth's passkeys, the way home uses them: the device always checks that it's really you, with Face ID,
 * a fingerprint or its passcode, and you never have to type your username.
 */
export function createPasskeyPlugin({ origin, setups }: PasskeyPluginOptions) {
  const refuse = (message: string, status: number) => new APIError(status as 400, { message, code: REFUSED_BY_HOME });

  return passkey({
    rpName: "Home",
    rpID: new URL(origin).hostname,
    origin,
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    advanced: { webAuthnChallengeCookie: PASSKEY_COOKIE },
    registration: {
      // Someone with an invite has no account yet. The setup says who they are, and our own code is the only one
      // that can start one (see ./passkeys.ts).
      requireSession: false,
      resolveUser: async ({ context }) => {
        const setup = setups.find(context);
        if (!setup) throw refuse("That took too long. Try again.", 400);
        // Not their account's ID. They're starting over, so a passkey they already have doesn't get in the way.
        return { id: randomUUID(), name: setup.username, displayName: setup.username };
      },
      afterVerification: async ({ context }) => {
        if (!context) return {}; // someone who's signed in is adding one
        const setup = setups.find(context);
        if (!setup) throw refuse("That took too long. Try again.", 400);
        try {
          return { userId: await setup.onChecked() };
        } catch (error) {
          if (error instanceof RequestError) throw refuse(error.message, error.status);
          throw error;
        }
      },
    },
  });
}
