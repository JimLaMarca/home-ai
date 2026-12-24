import { type Context, Hono } from "hono";
import { z } from "zod";
import type { AppEntry } from "../http/app-entry.ts";
import { normalizeUsername } from "../auth/account-rules.ts";
import type { Auth } from "../auth/auth.ts";
import type { UserRecord, UserStore } from "../auth/users.ts";
import { type HomeEnvironment, readBody, requireAdmin } from "../http/api.ts";
import type { CreatedLink, Invite, PeopleList, Person } from "../http/protocol.ts";
import { RequestError } from "../http/request-error.ts";
import type { InviteLink, LinkStore, PasswordResetLink } from "./one-time-links.ts";

export type PeopleRoutesOptions = {
  auth: Auth;
  users: UserStore;
  /**
   * removes an account, and everything of theirs
   */
  removePerson: (username: string) => Promise<void>;
  invites: LinkStore<InviteLink>;
  passwordResets: LinkStore<PasswordResetLink>;
  /**
   * where invite and password reset links point, like "https://mac.local:4321"; null uses the
   * address the admin is on
   */
  linkOrigin: string | null;
  apps: AppEntry[];
};

const MAX_NOTE_LENGTH = 60;

/**
 * Managing accounts from the admin page. Everything that changes something answers with the new list, except
 * making a link. You can't remove yourself or stop being an admin here, so there's always an admin left.
 */
export function createPeopleRoutes(options: PeopleRoutesOptions) {
  const { auth, users, removePerson, invites, passwordResets, linkOrigin, apps } = options;
  const appIdsSchema = z
    .array(z.string())
    .refine((appIds) => appIds.every((appId) => apps.some((app) => app.id === appId)))
    .transform((appIds) => [...new Set(appIds)]);
  const inviteSchema = z.object({ note: z.string().default(""), apps: appIdsSchema });
  const changeSchema = z.object({
    admin: z.boolean().optional(),
    apps: appIdsSchema.nullable().optional(),
    textAddress: z.string().optional(),
  });
  const getHint = (issue: z.core.$ZodIssue) =>
    issue.path[0] === "apps" ? "Pick from the apps on this server." : issue.message;

  /**
   * @returns the username of the admin who's asking
   */
  function getAdmin(context: Context<HomeEnvironment>): string {
    const { user } = context.var.requester;
    if (user) return user;
    throw new RequestError(
      "There are no accounts yet. Make the first one in the terminal: npm run user -- add <name>",
      403,
    );
  }

  async function listPeople(): Promise<PeopleList> {
    const people = await users.list();
    const isAdmin = (username: string) => people.some((user) => user.username === username && user.admin);
    return {
      people: people.map(describePerson),
      invites: invites
        .list()
        .filter((invite) => isAdmin(invite.createdBy))
        .map(describeInvite), // the rest don't work
      apps: apps.map(({ id, name }) => ({ id, name })),
    };
  }

  /**
   * Builds a link's address. The secret goes after the "#", which browsers never send, so it
   * stays out of any server's logs.
   */
  function buildLink(context: Context, page: string, secret: string, expiresAt: number): CreatedLink {
    const origin = linkOrigin ?? new URL(context.req.url).origin;
    return { url: `${origin}/${page}#${secret}`, expiresAt: new Date(expiresAt).toISOString() };
  }

  return (
    new Hono<HomeEnvironment>()
      .use(requireAdmin("Only admins can manage people."), async (context, next) => {
        getAdmin(context);
        await next();
      })
      .get("/people", async (context) => context.json(await listPeople()))
      .post("/people/:name", readBody(changeSchema, getHint), async (context) => {
        const admin = getAdmin(context);
        const username = normalizeUsername(context.req.param("name"));
        const { admin: isAdmin, apps: newApps, textAddress } = context.req.valid("json");
        if (username === admin && isAdmin === false)
          throw new RequestError("You can't stop being an admin yourself. Another admin can do it.");
        if (textAddress !== undefined) await users.setTextAddress(username, textAddress); // first, since it can be wrong
        if (isAdmin !== undefined) await users.setAdmin(username, isAdmin);
        if (newApps !== undefined) await users.setApps(username, newApps);
        console.log(`[people] ${admin} changed what ${username} can do`);
        return context.json(await listPeople());
      })
      .delete("/people/:name", async (context) => {
        const admin = getAdmin(context);
        const username = normalizeUsername(context.req.param("name"));
        if (username === admin) throw new RequestError("You can't remove your own account. Another admin can do it.");
        await removePerson(username);
        console.log(`[people] ${admin} removed ${username}`);
        return context.json(await listPeople());
      })
      .post("/people/:name/sign-out", async (context) => {
        const username = normalizeUsername(context.req.param("name"));
        await auth.logoutEverywhere(username);
        console.log(`[people] ${getAdmin(context)} signed ${username} out everywhere`);
        return context.json(await listPeople());
      })
      // The old password works until they use the link. A newer link replaces an older one.
      .post("/people/:name/reset-password", async (context) => {
        const admin = getAdmin(context);
        const username = normalizeUsername(context.req.param("name"));
        const user = await users.get(username);
        if (!user) throw new RequestError(`No user "${username}".`);
        for (const oldLink of passwordResets.list().filter((link) => link.userId === user.id))
          passwordResets.cancel(oldLink.id);
        const { link, token } = passwordResets.create({ userId: user.id, username, createdBy: admin });
        console.log(`[people] ${admin} made a password reset link for ${username}`);
        return context.json(buildLink(context, "reset-password", token, link.expiresAt));
      })
      .post("/invites", readBody(inviteSchema, getHint), (context) => {
        const admin = getAdmin(context);
        const { note, apps: appIds } = context.req.valid("json");
        const { link, token } = invites.create({
          note: note.trim().slice(0, MAX_NOTE_LENGTH),
          apps: appIds,
          createdBy: admin,
        });
        console.log(`[people] ${admin} made an invite`);
        return context.json(buildLink(context, "invite", token, link.expiresAt));
      })
      .delete("/invites/:id", async (context) => {
        invites.cancel(context.req.param("id"));
        return context.json(await listPeople());
      })
  );
}

function describePerson({ username, admin, apps, createdAt, textAddress }: UserRecord): Person {
  return { username, admin, apps: apps ?? null, createdAt, textAddress: textAddress ?? "" };
}

function describeInvite({ id, note, apps, createdBy, expiresAt }: InviteLink): Invite {
  return { id, note, apps, createdBy, expiresAt: new Date(expiresAt).toISOString() };
}
