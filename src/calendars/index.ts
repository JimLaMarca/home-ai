import path from "node:path";
import { config } from "../config.ts";
import { PersonalCalendars } from "./personal-calendars.ts";

// Google's public calendar of US holidays, unless the setting has another one.
const US_HOLIDAYS_LINK =
  "https://calendar.google.com/calendar/ical/en.usa%23holiday%40group.v.calendar.google.com/public/basic.ics";
const holidaysSetting = (process.env.HOME_AI_HOLIDAYS_LINK ?? "").trim();

/**
 * Shared by the home page, Family Hub and chat, so they all use the same downloaded copy.
 */
export const personalCalendars = new PersonalCalendars(path.join(config.dataDir, "personal-calendars.json"), {
  familyLink: (process.env.HOME_AI_FAMILY_CALENDAR_LINK ?? "").trim(),
  holidaysLink: holidaysSetting === "off" ? "" : holidaysSetting || US_HOLIDAYS_LINK,
});
