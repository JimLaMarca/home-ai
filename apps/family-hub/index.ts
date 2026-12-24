import { personalCalendars } from "../../src/calendars/index.ts";
import type { ExternalApp } from "../../src/http/external-app.ts";
import { familyHubConfig } from "./config.ts";
import { addSharedCalendars, CALENDAR_PATHS } from "./shared-calendars.ts";

/**
 * Family Hub, as the home server sees it. It has no accounts of its own, so the home login is the
 * only one.
 */
export const familyHubApp: ExternalApp = {
  port: familyHubConfig.port,
  upstreamUrl: familyHubConfig.url,
  topBarSelector: ".topbar",
  topBarLink: {
    title: "Add your calendar",
    homePath: "/#my-calendar",
    icon: "M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 16H5V10h14v10zm-8-1h2v-3h3v-2h-3v-3h-2v3H8v2h3z",
  },
  changedReplies: { paths: CALENDAR_PATHS, change: (body, url) => addSharedCalendars(body, url, personalCalendars) },
};
