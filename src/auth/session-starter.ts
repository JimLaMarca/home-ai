import { createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";

/**
 * Lets our own code sign someone in who just set up a passkey. It has no web address, so nobody can reach it from
 * outside.
 *
 * Better Auth can also do this while it saves the passkey, but it locks the database for that. Making an invited
 * person's account in the middle of it would then wait forever.
 */
export const sessionStarter = {
  id: "session-starter",
  endpoints: {
    startSessionFor: createAuthEndpoint({ method: "POST", body: z.object({ userId: z.string() }) }, async (context) => {
      const { internalAdapter } = context.context;
      const user = await internalAdapter.findUserById(context.body.userId);
      if (!user) throw new Error("There's no such account.");
      await setSessionCookie(context, { session: await internalAdapter.createSession(user.id), user });
    }),
  },
};
