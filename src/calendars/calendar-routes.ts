// Your own calendar, from the account menu. Only you can add, share or remove it, not even an admin can. The
// link is never sent back.
//
//   GET    /api/my-calendar          have you added one, and is it shared
//   POST   /api/my-calendar          {link, isShared} -> tries the link, then saves it; "" keeps the one you have
//   DELETE /api/my-calendar

import type http from "node:http";
import { asString, readJsonBody, sendError, sendJson } from "../http/json.ts";
import type { MyCalendar } from "../http/protocol.ts";
import { CalendarError } from "./download-calendar.ts";
import type { PersonalCalendars } from "./personal-calendars.ts";

/**
 * @param username who's signed in; null when login is off
 * @returns false if it isn't one of these routes
 */
export async function handleCalendarRequest(
  calendars: PersonalCalendars,
  request: http.IncomingMessage,
  response: http.ServerResponse,
  route: string,
  username: string | null,
): Promise<boolean> {
  if (!["GET", "POST", "DELETE"].some((method) => route === `${method} /api/my-calendar`)) return false;
  if (!username) {
    sendError(response, 403, "You need an account to add your own calendar.");
    return true;
  }
  try {
    if (request.method === "POST") {
      const { link, isShared } = await readJsonBody(request);
      await calendars.save(username, asString(link), isShared === true);
    }
    if (request.method === "DELETE") calendars.remove(username);
  } catch (error) {
    if (!(error instanceof CalendarError)) throw error;
    sendError(response, 400, error.message);
    return true;
  }
  const settings = calendars.getSettings(username);
  sendJson(response, 200, {
    isAdded: settings !== null,
    isShared: settings?.isShared ?? false,
    name: settings?.name ?? "",
  } satisfies MyCalendar);
  return true;
}
