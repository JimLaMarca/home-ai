// Managing accounts from the admin page, and what invite and password reset links do.
//
//   POST   /api/invites/check              {token} -> what the invite is for         (anyone with the link)
//   POST   /api/invites/check-username     {token, username} -> is it free          (anyone with the link)
//   POST   /api/invites/accept             {token, username, password} -> signs in   (anyone with the link)
//   POST   /api/password-resets/check      {token} -> whose password it changes     (anyone with the link)
//   POST   /api/password-resets/accept     {token, password} -> signs in            (anyone with the link)
//   GET    /api/people                     every account and open invite             (admins, like the rest)
//   POST   /api/people/<name>              {admin?, apps?}
//   POST   /api/people/<name>/sign-out     ends their sessions on every device
//   POST   /api/people/<name>/reset-password   -> a link for picking a new password
//   DELETE /api/people/<name>
//   POST   /api/invites                    {note, apps} -> the link
//   DELETE /api/invites/<id>
//
// You can't remove yourself or stop being an admin here, so there's always an admin left.

import type http from "node:http";
import type { AppEntry } from "../apps.ts";
import { normalizeUsername } from "../auth/account-rules.ts";
import type { Auth, Identity } from "../auth/auth.ts";
import { buildSessionCookie } from "../auth/session-cookie.ts";
import { UserError, type UserRecord, type UserStore } from "../auth/users.ts";
import type { PersonalCalendars } from "../calendars/personal-calendars.ts";
import { asString, readJsonBody, sendError, sendJson } from "../http/json.ts";
import type {
  AuthStatus,
  CreatedLink,
  Invite,
  InviteDetails,
  PasswordResetDetails,
  PeopleList,
  Person,
  UsernameCheck,
} from "../http/protocol.ts";
import type { InviteLink, LinkRecord, LinkStore, PasswordResetLink } from "./one-time-links.ts";

const MAX_NOTE_LENGTH = 60;
const DEAD_INVITE = "This invite link doesn't work anymore. Ask for a new one.";
const DEAD_PASSWORD_RESET = "This link doesn't work anymore. Ask for a new one.";

type PeopleRoutesOptions = {
  auth: Auth;
  users: UserStore;
  calendars: PersonalCalendars;
  invites: LinkStore<InviteLink>;
  passwordResets: LinkStore<PasswordResetLink>;
  linkOrigin: string | null;
  apps: AppEntry[];
  secure: boolean;
};

function describePerson({ username, admin, apps, createdAt }: UserRecord): Person {
  return { username, admin, apps: apps ?? null, createdAt };
}

function describeInvite({ id, note, apps, createdBy, expiresAt }: InviteLink): Invite {
  return { id, note, apps, createdBy, expiresAt: new Date(expiresAt).toISOString() };
}

export function createPeopleRoutes({
  auth,
  users,
  calendars,
  invites,
  passwordResets,
  linkOrigin,
  apps,
  secure,
}: PeopleRoutesOptions) {
  /**
   * Checks a list of app IDs from a request.
   *
   * @throws UserError if it isn't a list, or names an app that isn't here
   */
  function readAppIds(value: unknown): string[] {
    if (!Array.isArray(value) || !value.every((appId) => apps.some((app) => app.id === appId))) {
      throw new UserError("Pick from the apps on this server.");
    }
    return [...new Set(value as string[])];
  }

  /**
   * Finds the invite or password reset with this secret. It stops working if whoever sent it
   * isn't an admin anymore.
   */
  async function findWorkingLink<Link extends LinkRecord<object>>(
    links: LinkStore<Link>,
    token: string,
  ): Promise<Link | undefined> {
    const link = links.find(token);
    const sender = link && (await users.get(link.createdBy));
    return sender?.admin ? link : undefined;
  }

  /**
   * Builds a link's address. The secret goes after the "#", which browsers never send, so it
   * stays out of any server's logs.
   */
  function buildCreatedLink(page: string, token: string, expiresAt: number, origin: string): CreatedLink {
    return { url: `${linkOrigin ?? origin}/${page}#${token}`, expiresAt: new Date(expiresAt).toISOString() };
  }

  /**
   * Signs someone in with the password they just picked.
   */
  async function sendSignedIn(response: http.ServerResponse, user: UserRecord, password: string): Promise<void> {
    response.setHeader("set-cookie", buildSessionCookie(await auth.startSession(user.username, password), secure));
    sendJson(response, 200, {
      required: true,
      authenticated: true,
      user: user.username,
      admin: user.admin,
    } satisfies AuthStatus);
  }

  async function checkInvite(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const body = await readJsonBody(request);
    const invite = await findWorkingLink(invites, asString(body.token));
    if (!invite) return sendError(response, 410, DEAD_INVITE);
    const appNames = apps.filter((app) => invite.apps.includes(app.id)).map((app) => app.name);
    sendJson(response, 200, { invitedBy: invite.createdBy, appNames } satisfies InviteDetails);
  }

  /**
   * Needs a working invite, so strangers can't use it to find out who has an account.
   */
  async function checkUsername(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const body = await readJsonBody(request);
    if (!(await findWorkingLink(invites, asString(body.token)))) return sendError(response, 410, DEAD_INVITE);
    sendJson(response, 200, {
      problem: await users.getInvitedNameProblem(asString(body.username)),
    } satisfies UsernameCheck);
  }

  async function acceptInvite(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const body = await readJsonBody(request);
    const invite = await findWorkingLink(invites, asString(body.token));
    if (!invite) return sendError(response, 410, DEAD_INVITE);
    const password = asString(body.password);
    const user = await invites.use(invite, () => users.addInvited(asString(body.username), password, invite.apps));
    if (!user) return sendError(response, 410, DEAD_INVITE);
    console.log(`[people] ${user.username} joined with an invite from ${invite.createdBy}`);
    await sendSignedIn(response, user, password);
  }

  /**
   * Finds a password reset that still works, and the account it's for.
   */
  async function findPasswordReset(token: string): Promise<{ link: PasswordResetLink; user: UserRecord } | undefined> {
    const link = await findWorkingLink(passwordResets, token);
    const user = link && (await users.get(link.username));
    return user && user.id === link.userId ? { link, user } : undefined;
  }

  async function checkPasswordReset(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const body = await readJsonBody(request);
    const reset = await findPasswordReset(asString(body.token));
    if (!reset) return sendError(response, 410, DEAD_PASSWORD_RESET);
    sendJson(response, 200, { username: reset.user.username } satisfies PasswordResetDetails);
  }

  async function acceptPasswordReset(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const body = await readJsonBody(request);
    const reset = await findPasswordReset(asString(body.token));
    if (!reset) return sendError(response, 410, DEAD_PASSWORD_RESET);
    const { link, user } = reset;
    const password = asString(body.password);
    const wasUsed = await passwordResets.use(link, async () => {
      await users.setPassword(user.username, password); // signs them out everywhere too
      return true;
    });
    if (!wasUsed) return sendError(response, 410, DEAD_PASSWORD_RESET);
    console.log(`[people] ${user.username} picked a new password with a link from ${link.createdBy}`);
    await sendSignedIn(response, user, password);
  }

  async function createInvite(
    request: http.IncomingMessage,
    response: http.ServerResponse,
    origin: string,
    admin: string,
  ): Promise<void> {
    const body = await readJsonBody(request);
    const note = asString(body.note).trim().slice(0, MAX_NOTE_LENGTH);
    const { link, token } = invites.create({ note, apps: readAppIds(body.apps), createdBy: admin });
    console.log(`[people] ${admin} made an invite`);
    sendJson(response, 200, buildCreatedLink("invite", token, link.expiresAt, origin));
  }

  /**
   * Makes a link for picking a new password. The old password works until they use it. A newer
   * link replaces an older one.
   */
  async function createPasswordReset(
    response: http.ServerResponse,
    username: string,
    origin: string,
    admin: string,
  ): Promise<void> {
    const user = await users.get(username);
    if (!user) throw new UserError(`No user "${username}".`);
    for (const oldLink of passwordResets.list().filter((link) => link.userId === user.id))
      passwordResets.cancel(oldLink.id);
    const { link, token } = passwordResets.create({ userId: user.id, username: user.username, createdBy: admin });
    console.log(`[people] ${admin} made a password reset link for ${user.username}`);
    sendJson(response, 200, buildCreatedLink("reset-password", token, link.expiresAt, origin));
  }

  async function changePerson(request: http.IncomingMessage, username: string, admin: string): Promise<void> {
    const body = await readJsonBody(request);
    const newApps = body.apps === undefined || body.apps === null ? body.apps : readAppIds(body.apps);
    if (typeof body.admin === "boolean") {
      if (username === admin && !body.admin)
        throw new UserError("You can't stop being an admin yourself. Another admin can do it.");
      await users.setAdmin(username, body.admin);
    }
    if (newApps !== undefined) await users.setApps(username, newApps);
    console.log(`[people] ${admin} changed what ${username} can do`);
  }

  async function removePerson(username: string, admin: string): Promise<void> {
    if (username === admin) throw new UserError("You can't remove your own account. Another admin can do it.");
    await users.remove(username);
    calendars.remove(username);
    console.log(`[people] ${admin} removed ${username}`);
  }

  async function signOutPerson(username: string, admin: string): Promise<void> {
    await auth.logoutEverywhere(username);
    console.log(`[people] ${admin} signed ${username} out everywhere`);
  }

  async function sendPeople(response: http.ServerResponse): Promise<void> {
    const people = await users.list();
    const isAdmin = (username: string) => people.some((user) => user.username === username && user.admin);
    sendJson(response, 200, {
      people: people.map(describePerson),
      invites: invites
        .list()
        .filter((invite) => isAdmin(invite.createdBy))
        .map(describeInvite), // the rest don't work
      apps: apps.map(({ id, name }) => ({ id, name })),
    } satisfies PeopleList);
  }

  /**
   * Routes one admin request. Changes answer with the updated list.
   *
   * @returns false if it isn't one of these routes
   */
  async function routeAdminRequest(
    request: http.IncomingMessage,
    response: http.ServerResponse,
    url: URL,
    admin: string,
  ): Promise<boolean> {
    const [, , section, rawName, action, ...rest] = url.pathname.split("/"); // "/api/people/dani/sign-out"
    const name = normalizeUsername(rawName ?? "");
    const route = [request.method, section, ...(rawName ? ["<name>"] : []), ...(action ? [action] : [])].join(" ");
    if (rest.length > 0) return false;

    if (route === "POST invites") {
      await createInvite(request, response, url.origin, admin);
      return true;
    }
    if (route === "POST people <name> reset-password") {
      await createPasswordReset(response, name, url.origin, admin);
      return true;
    }
    if (route === "POST people <name>") await changePerson(request, name, admin);
    else if (route === "POST people <name> sign-out") await signOutPerson(name, admin);
    else if (route === "DELETE people <name>") await removePerson(name, admin);
    else if (route === "DELETE invites <name>") invites.cancel(name);
    else if (route !== "GET people") return false;
    await sendPeople(response);
    return true;
  }

  /**
   * Turns a UserError, like a username that's taken, into a message for the page.
   */
  async function sendUserErrors(response: http.ServerResponse, handle: () => Promise<boolean>): Promise<boolean> {
    try {
      return await handle();
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      sendError(response, 400, error.message);
      return true;
    }
  }

  return {
    /**
     * The routes for people who don't have an account yet.
     *
     * @returns false if it isn't one of these routes
     */
    handlePublicRequest(request: http.IncomingMessage, response: http.ServerResponse, route: string): Promise<boolean> {
      return sendUserErrors(response, async () => {
        if (route === "POST /api/invites/check") await checkInvite(request, response);
        else if (route === "POST /api/invites/check-username") await checkUsername(request, response);
        else if (route === "POST /api/invites/accept") await acceptInvite(request, response);
        else if (route === "POST /api/password-resets/check") await checkPasswordReset(request, response);
        else if (route === "POST /api/password-resets/accept") await acceptPasswordReset(request, response);
        else return false;
        return true;
      });
    },

    /**
     * Everything the admin page does. Refuses anyone who isn't signed in as an admin.
     *
     * @returns false if it isn't one of these routes
     */
    handleAdminRequest(
      request: http.IncomingMessage,
      response: http.ServerResponse,
      url: URL,
      requester: Identity,
    ): Promise<boolean> {
      return sendUserErrors(response, async () => {
        if (!/^\/api\/(people|invites)(\/|$)/.test(url.pathname)) return false;
        const { user, admin } = requester;
        if (!admin) sendError(response, 403, "Only admins can manage people.");
        else if (!user)
          sendError(
            response,
            403,
            "There are no accounts yet. Make the first one in the terminal: npm run user -- add <name>",
          );
        else return routeAdminRequest(request, response, url, user);
        return true;
      });
    },
  };
}
