import path from "node:path";
import { Hono } from "hono";
import { PersonalCalendars } from "../src/calendars/personal-calendars.ts";
import { AppSignIns } from "../src/gateway/app-sign-ins.ts";
import type { HomeOptions } from "../src/home.ts";
import type { HomeEnvironment } from "../src/http/api.ts";
import type { MountedAppEntry } from "../src/http/app-entry.ts";
import { openInvites, openPasswordResets } from "../src/people/one-time-links.ts";

type NeededOptions = Pick<HomeOptions, "auth" | "users" | "passkeys" | "apps" | "port"> & {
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
    invites: openInvites(path.join(folder, "invites.json")),
    passwordResets: openPasswordResets(path.join(folder, "password-resets.json")),
    linkOrigin: null,
    passwordsAllowed: true,
    behindProxy: false,
    appSignIns: new AppSignIns(),
    appRoutes: new Map(needed.apps.map((app) => [app.id, makeAppRoutes(app.id)])),
    unavailableApps: new Set(),
    loginService: null,
    readServerStatus: () => Promise.reject(new Error("not used here")),
    readServerLog: () => Promise.reject(new Error("not used here")),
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
  const app = {
    start: async () => makeAppRoutes(id),
    stop: async () => {},
    describe: () => id,
    isBusy: () => false,
  };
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
