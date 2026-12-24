import path from "node:path";
import { Hono } from "hono";
import { PersonalCalendars } from "../src/calendars/personal-calendars.ts";
import type { HomeOptions } from "../src/home.ts";
import type { HomeEnvironment } from "../src/http/api.ts";
import type { MountedAppEntry } from "../src/http/app-entry.ts";
import { INVITE_TTL_MS, LinkStore, PASSWORD_RESET_TTL_MS } from "../src/people/one-time-links.ts";

type NeededOptions = Pick<HomeOptions, "auth" | "users" | "apps" | "port"> & {
  /**
   * where everything it saves goes, and the built pages are
   */
  folder: string;
};

/**
 * Everything the home handler needs, for a test. What the test cares about can be replaced.
 */
export function makeHomeOptions({ folder, ...needed }: NeededOptions, changes: Partial<HomeOptions> = {}): HomeOptions {
  return {
    calendars: new PersonalCalendars(path.join(folder, "personal-calendars.json")),
    invites: new LinkStore(path.join(folder, "invites.json"), INVITE_TTL_MS),
    passwordResets: new LinkStore(path.join(folder, "password-resets.json"), PASSWORD_RESET_TTL_MS),
    linkOrigin: null,
    appRoutes: new Map(needed.apps.map((app) => [app.id, makeAppRoutes(app.id)])),
    unavailableApps: new Set(),
    loginService: null,
    readServerStatus: () => Promise.reject(new Error("not used here")),
    allowedHosts: new Set(["127.0.0.1"]),
    publicHost: "mac.local",
    secure: false,
    caCertificate: null,
    webFolder: folder,
    ...needed,
    ...changes,
  };
}

/**
 * A pretend app inside home.
 */
export function makeMountedApp(id: string): MountedAppEntry {
  const app = { start: async () => makeAppRoutes(id), stop: async () => {}, describe: () => id };
  return { id, name: id.toUpperCase(), description: `the ${id} app`, href: `/${id}/`, kind: "mounted", app };
}

/**
 * Answers everything with the path it was asked for, and who asked.
 */
function makeAppRoutes(id: string): Hono<HomeEnvironment> {
  return new Hono<HomeEnvironment>().all("/*", (context) =>
    context.json({ app: id, path: context.req.path, user: context.var.requester.user }),
  );
}
