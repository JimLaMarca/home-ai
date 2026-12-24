import { type Context, Hono } from "hono";
import { z } from "zod";
import type { AppEntry } from "../http/app-entry.ts";
import { normalizeUsername } from "../auth/account-rules.ts";
import type { Auth } from "../auth/auth.ts";
import { requirePasswordsAllowed } from "../auth/auth-routes.ts";
import { describeDevice } from "../auth/describe-device.ts";
import { readNewPasskey } from "../auth/passkey-routes.ts";
import type { PasskeySetup } from "../auth/passkey-setups.ts";
import type { Passkeys } from "../auth/passkeys.ts";
import { sendPasskeyCookie, signInBrowser } from "../auth/send-cookies.ts";
import type { SessionCookieOptions } from "../auth/session-cookie.ts";
import type { UserRecord, UserStore } from "../auth/users.ts";
import { type HomeEnvironment, readBody } from "../http/api.ts";
import type { AuthStatus, InviteDetails, PasswordResetDetails, UsernameCheck } from "../http/protocol.ts";
import { RequestError } from "../http/request-error.ts";
import type { InviteLink, LinkStore, PasswordResetLink, SavedLink } from "./one-time-links.ts";

export type LinkRoutesOptions = SessionCookieOptions & {
  auth: Auth;
  users: UserStore;
  passkeys: Passkeys;
  /**
   * false when only passkeys may sign people in
   */
  passwordsAllowed: boolean;
  invites: LinkStore<InviteLink>;
  passwordResets: LinkStore<PasswordResetLink>;
  apps: AppEntry[];
};

const DEAD_INVITE = "This invite link doesn't work anymore. Ask for a new one.";
const DEAD_PASSWORD_RESET = "This link doesn't work anymore. Ask for a new one.";

const token = z.string();

/**
 * What invite and reset links do. Either one can set up a password or a passkey. Anyone
 * with a link can use these, so each one checks the link first.
 */
export function createLinkRoutes(options: LinkRoutesOptions) {
  const { auth, users, passkeys, passwordsAllowed, invites, passwordResets, apps } = options;
  const needsPasswords = requirePasswordsAllowed(passwordsAllowed);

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
   * Uses up an invite and makes the account. Checks everything again, since setting up a passkey takes a while.
   *
   * @param password null when they set up a passkey instead
   */
  async function acceptInvite(secret: string, username: string, password: string | null): Promise<UserRecord> {
    const invite = await findInvite(secret);
    const user = await invites.use(invite, () => users.addInvited(username, password, invite.apps));
    if (!user) throw new RequestError(DEAD_INVITE, 410);
    console.log(`[people] ${user.username} joined with an invite from ${invite.createdBy}`);
    return user;
  }

  /**
   * Uses up a reset link. Their old password, passkeys and sign-ins all stop working.
   *
   * @param password null when they set up a passkey instead
   */
  async function acceptPasswordReset(secret: string, password: string | null): Promise<UserRecord> {
    const { link, user } = await findPasswordReset(secret);
    const accountId = await passwordResets.use(link, () => users.replaceSignIn(user.username, password));
    if (!accountId) throw new RequestError(DEAD_PASSWORD_RESET, 410);
    console.log(`[people] ${user.username} set up a new sign-in with a link from ${link.createdBy}`);
    return user;
  }

  async function sendPasskeyQuestion(context: Context, setup: PasskeySetup) {
    const question = await passkeys.startSetup(setup);
    sendPasskeyCookie(context, question.cookie, options);
    return question.options;
  }

  /**
   * Signs someone in with the password they just picked.
   */
  async function signIn(context: Context, user: UserRecord, password: string): Promise<AuthStatus> {
    const session = await auth.startSession(user.username, password);
    await signInBrowser(context, auth, session, options);
    return { required: true, authenticated: true, user: user.username, admin: user.admin };
  }

  return (
    new Hono<HomeEnvironment>()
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
        needsPasswords,
        readBody(z.object({ token, username: z.string(), password: z.string() })),
        async (context) => {
          const { username, password, ...body } = context.req.valid("json");
          const user = await acceptInvite(body.token, username, password);
          return context.json(await signIn(context, user, password));
        },
      )
      .post("/invites/start-passkey", readBody(z.object({ token, username: z.string() })), async (context) => {
        const { username, ...body } = context.req.valid("json");
        await findInvite(body.token);
        const problem = await users.getInvitedNameProblem(username);
        if (problem) throw new RequestError(problem);
        const onChecked = async () => (await acceptInvite(body.token, username, null)).id;
        return context.json(await sendPasskeyQuestion(context, { username: normalizeUsername(username), onChecked }));
      })
      .post("/password-resets/check", readBody(z.object({ token })), async (context) => {
        const { user } = await findPasswordReset(context.req.valid("json").token);
        return context.json({ username: user.username } satisfies PasswordResetDetails);
      })
      .post(
        "/password-resets/accept",
        needsPasswords,
        readBody(z.object({ token, password: z.string() })),
        async (context) => {
          const { password, ...body } = context.req.valid("json");
          return context.json(await signIn(context, await acceptPasswordReset(body.token, password), password));
        },
      )
      .post("/password-resets/start-passkey", readBody(z.object({ token })), async (context) => {
        const body = context.req.valid("json");
        const { user } = await findPasswordReset(body.token);
        const onChecked = async () => (await acceptPasswordReset(body.token, null)).id;
        return context.json(await sendPasskeyQuestion(context, { username: user.username, onChecked }));
      })
      // The end of both. The cookie says which link it's for, and that link gets used up here.
      .post("/links/finish-passkey", readNewPasskey(), async (context) => {
        const deviceName = describeDevice(context.req.header("user-agent"));
        const { answer } = context.req.valid("json");
        const session = await passkeys.finishSetup(context.req.header("cookie"), answer, deviceName);
        await signInBrowser(context, auth, session, options);
        return context.json({ signedIn: true });
      })
  );
}
