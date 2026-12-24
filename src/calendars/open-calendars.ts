import path from "node:path";
import { config } from "../config.ts";
import { PersonalCalendars } from "./personal-calendars.ts";

/**
 * Opens the calendars people added. The home page, Family Hub and chat all get the same one, so they use the same
 * downloaded copy.
 */
export function openPersonalCalendars(): PersonalCalendars {
  return new PersonalCalendars(path.join(config.dataDir, "personal-calendars.json"), {
    familyLink: config.familyCalendarLink,
    holidaysLink: config.holidaysLink,
  });
}
