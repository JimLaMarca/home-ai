import path from "node:path";
import type { PersonalCalendars } from "../../src/calendars/personal-calendars.ts";
import type { ExternalAppEntry } from "../../src/http/app-entry.ts";
import { familyHubConfig } from "./config.ts";
import { addSharedCalendars, CALENDAR_PATHS } from "./shared-calendars.ts";

/**
 * It gets the calendar from Google again every few minutes, and keeps notes on how that and its own hourly jobs went.
 */
const REFRESHED_ROWS = {
  events: "1", // all of them
  served_days: "1",
  kv: "key LIKE 'calendar!_%' ESCAPE '!' OR key LIKE 'caldav!_%' ESCAPE '!' OR key IN ('backups.in_app', 'backup_status')",
};

/**
 * Family Hub, as the home server sees it. It has no accounts of its own, so the home login is the
 * only one.
 */
export function createFamilyHubApp({ calendars }: { calendars: PersonalCalendars }): ExternalAppEntry {
  const { port, address, url, dataFolder } = familyHubConfig;
  return {
    id: "family-hub",
    name: "Family Hub",
    description: "The family calendar and to-dos.",
    href: `${address}/`,
    kind: "external",
    app: {
      port,
      upstreamUrl: url,
      container: {
        name: "family-hub",
        checkPath: "/api/version",
        composeScript: path.join(import.meta.dirname, "compose.ts"),
        data: { folder: dataFolder, mountedAt: "/data", refreshedRows: REFRESHED_ROWS },
      },
      topBarSelector: ".topbar",
      topBarLink: {
        title: "Add your calendar",
        homePath: "/#my-calendar",
        icon: "M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 16H5V10h14v10zm-8-1h2v-3h3v-2h-3v-3h-2v3H8v2h3z",
      },
      changedReplies: { paths: CALENDAR_PATHS, change: (body, url) => addSharedCalendars(body, url, calendars) },
    },
  };
}
