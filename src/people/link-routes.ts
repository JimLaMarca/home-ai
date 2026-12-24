import { type Context, Hono } from "hono";
import { z } from "zod";
import type { AppEntry } from "../http/app-entry.ts";
import type { Auth } from "../auth/auth.ts";
import { buildSessionCookies, type SessionCookieOptions } from "../auth/session-cookie.ts";
import type { UserRecord, UserStore } from "../auth/users.ts";
import { type HomeEnvironment, readBody } from "../http/api.ts";
import type { AuthStatus, InviteDetails, PasswordResetDetails, UsernameCheck } from "../http/protocol.ts";
import { RequestError } from "../http/request-error.ts";
import type { InviteLink, LinkStore, PasswordResetLink, SavedLink } from "./one-time-links.ts";

export type LinkRoutesOptions = SessionCookieOptions & {
  auth: Auth;
  users: UserStore;
  invites: LinkStore<InviteLink>;
  passwordResets: LinkStore<PasswordResetLink>;
  apps: AppEntry[];
};

const DEAD_INVITE = "This invite link doesn't work anymore. Ask for a new one.";
const DEAD_PASSWORD_RESET = "This link doesn't work anymore. Ask for a new one.";

const token = z.string();

/**
 * What invite and password reset links do. Anyone with a link can use these, so each one checks the link first.
 */
export function createLinkRoutes(options: LinkRoutesOptions) {
  const { auth, users, invites, passwordResets, apps } = options;

  /**
   * Finds the invite or password reset with this secret. It stops working if whoever sent it
   * isn't an admin anymore.
   */
  async function findWorkingLink<Link extends SavedLink>(
    links: LinkStore<Link>,
    secret: string,
  ): Promise<Link | undefined> {
    const link = links.find(secret);
    const sender = link && (await users.get(link.createdBy));
    return sender?.admin ? link : undefined;
  }

  async function findInvite(secret: string): Promise<InviteLink> {
    const invite = await findWorkingLink(invites, secret);
    if (!invite) throw new RequestError(DEAD_INVITE, 410);
    return invite;
  }

  /**
   * Finds a password reset that still works, and the account it's for.
   */
  async function findPasswordReset(secret: string): Promise<{ link: PasswordResetLink; user: UserRecord }> {
    const link = await findWorkingLink(passwordResets, secret);
    const user = link && (await users.get(link.username));
    if (!link || !user || user.id !== link.userId) throw new RequestError(DEAD_PASSWORD_RESET, 410);
    return { link, user };
  }

  /**
   * Signs someone in with the password they just picked.
   */
  async function signIn(context: Context, user: UserRecord, password: string): Promise<AuthStatus> {
    const session = await auth.startSession(user.username, password);
    for (const cookie of buildSessionCookies(session, options)) context.header("set-cookie", cookie, { append: true });
    return { required: true, authenticated: true, user: user.username, admin: user.admin };
  }

  return new Hono<HomeEnvironment>()
    .post("/invites/check", readBody(z.object({ token })), async (context) => {
      const invite = await findInvite(context.req.valid("json").token);
      const appNames = apps.filter((app) => invite.apps.includes(app.id)).map((app) => app.name);
      return context.json({ invitedBy: invite.createdBy, appNames } satisfies InviteDetails);
    })
    .post("/invites/check-username", readBody(z.object({ token, username: z.string() })), async (context) => {
      const body = context.req.valid("json");
      await findInvite(body.token); // so strangers can't use this to find out who has an account
      return context.json({ problem: await users.getInvitedNameProblem(body.username) } satisfies UsernameCheck);
    })
    .post(
      "/invites/accept",
      readBody(z.object({ token, username: z.string(), password: z.string() })),
      async (context) => {
        const { username, password, ...body } = context.req.valid("json");
        const invite = await findInvite(body.token);
        const user = await invites.use(invite, () => users.addInvited(username, password, invite.apps));
        if (!user) throw new RequestError(DEAD_INVITE, 410);
        console.log(`[people] ${user.username} joined with an invite from ${invite.createdBy}`);
        return context.json(await signIn(context, user, password));
      },
    )
    .post("/password-resets/check", readBody(z.object({ token })), async (context) => {
      const { user } = await findPasswordReset(context.req.valid("json").token);
      return context.json({ username: user.username } satisfies PasswordResetDetails);
    })
    .post("/password-resets/accept", readBody(z.object({ token, password: z.string() })), async (context) => {
      const { password, ...body } = context.req.valid("json");
      const { link, user } = await findPasswordReset(body.token);
      const wasUsed = await passwordResets.use(link, async () => {
        await users.setPassword(user.username, password); // signs them out everywhere too
        return true;
      });
      if (!wasUsed) throw new RequestError(DEAD_PASSWORD_RESET, 410);
      console.log(`[people] ${user.username} picked a new password with a link from ${link.createdBy}`);
      return context.json(await signIn(context, user, password));
    });
}
