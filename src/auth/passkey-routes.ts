import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/browser";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { type HomeEnvironment, readBody, requireSignIn } from "../http/api.ts";
import { getClientAddress } from "../http/client-address.ts";
import type { MyPasskeys, SignInOptions } from "../http/protocol.ts";
import { RequestError } from "../http/request-error.ts";
import type { Auth } from "./auth.ts";
import { describeDevice } from "./describe-device.ts";
import type { Passkeys } from "./passkeys.ts";
import { sendPasskeyCookie, signInBrowser } from "./send-cookies.ts";
import type { SessionCookieOptions } from "./session-cookie.ts";

export type PasskeyRoutesOptions = SessionCookieOptions & {
  auth: Auth;
  passkeys: Passkeys;
  /**
   * false when only passkeys may sign people in
   */
  passwordsAllowed: boolean;
  behindProxy: boolean;
};

/**
 * What the browser sends back from a passkey. Better Auth checks what's in it.
 */
function readAnswer<Answer extends { id: string }>() {
  const isAnswer = z.object({ id: z.string(), response: z.object({}) });
  return readBody(z.object({ answer: z.custom<Answer>((value) => isAnswer.safeParse(value).success) }));
}

export const readNewPasskey = readAnswer<RegistrationResponseJSON>;

/**
 * Signing in with a passkey, and managing your own.
 */
export function createPasskeyRoutes({
  auth,
  passkeys,
  passwordsAllowed,
  behindProxy,
  ...cookies
}: PasskeyRoutesOptions) {
  const getUsername = (context: Context<HomeEnvironment>): string => {
    const { user } = context.var.requester;
    if (!user) throw new RequestError("You need an account for this.", 403);
    return user;
  };

  const describeMine = async (context: Context<HomeEnvironment>): Promise<MyPasskeys> => {
    const saved = await passkeys.list(getUsername(context));
    return {
      passkeys: saved.map(({ id, name, createdAt }) => ({ id, name, createdAt: createdAt.toISOString() })),
      signedInRecently: await passkeys.signedInRecently(context.req.header("cookie")),
      address: passkeys.workAt(context.req.header("host")) ? null : passkeys.origin,
    };
  };

  return (
    new Hono<HomeEnvironment>()
      .get("/sign-in-options", (context) => {
        const options = { passkeys: passkeys.workAt(context.req.header("host")), passwords: passwordsAllowed };
        return context.json(options satisfies SignInOptions);
      })
      .post("/passkey-sign-in/start", async (context) => {
        const question = await passkeys.startSignIn(getClientAddress(context.env.incoming, behindProxy));
        sendPasskeyCookie(context, question.cookie, cookies);
        return context.json(question.options);
      })
      .post("/passkey-sign-in/finish", readAnswer<AuthenticationResponseJSON>(), async (context) => {
        const address = getClientAddress(context.env.incoming, behindProxy);
        try {
          const { answer } = context.req.valid("json");
          const { token, username } = await passkeys.finishSignIn(context.req.header("cookie"), answer);
          console.log(`[auth] ${username} signed in with a passkey from ${address}`);
          await signInBrowser(context, auth, token, cookies);
          return context.json({ signedIn: true });
        } catch (error) {
          if (error instanceof RequestError) console.warn(`[auth] failed passkey sign-in from ${address}`);
          throw error;
        }
      })
      // From here on, it's about your own.
      .use("/my-passkeys/*", requireSignIn)
      .get("/my-passkeys", async (context) => context.json(await describeMine(context)))
      .post("/my-passkeys/start", async (context) => {
        const question = await passkeys.startAdding(context.req.header("cookie"), getUsername(context));
        sendPasskeyCookie(context, question.cookie, cookies);
        return context.json(question.options);
      })
      .post("/my-passkeys/finish", readNewPasskey(), async (context) => {
        const deviceName = describeDevice(context.req.header("user-agent"));
        await passkeys.finishAdding(context.req.header("cookie"), context.req.valid("json").answer, deviceName);
        console.log(`[auth] ${getUsername(context)} added a passkey (${deviceName})`);
        return context.json(await describeMine(context));
      })
      .delete("/my-passkeys/:id", async (context) => {
        await passkeys.remove(getUsername(context), context.req.param("id"), passwordsAllowed);
        console.log(`[auth] ${getUsername(context)} removed a passkey`);
        return context.json(await describeMine(context));
      })
  );
}
