import { type Context, Hono } from "hono";
import { z } from "zod";
import { type HomeEnvironment, readBody } from "../http/api.ts";
import type { MyCalendar } from "../http/protocol.ts";
import { RequestError } from "../http/request-error.ts";
import type { PersonalCalendars } from "./personal-calendars.ts";

const saveSchema = z.object({
  /**
   * "" keeps the calendar they have
   */
  link: z.string(),
  isShared: z.boolean(),
});

/**
 * Your own calendar, from the account menu. Only you can add, share or remove it, not even an admin can. The
 * link is never sent back.
 */
export function createCalendarRoutes(calendars: PersonalCalendars) {
  const getUsername = (context: Context<HomeEnvironment>): string => {
    const { user } = context.var.requester;
    if (!user) throw new RequestError("You need an account to add your own calendar.", 403);
    return user;
  };
  const describeCalendar = (username: string): MyCalendar => {
    const settings = calendars.getSettings(username);
    return { isAdded: settings !== null, isShared: settings?.isShared ?? false, name: settings?.name ?? "" };
  };

  return new Hono<HomeEnvironment>()
    .get("/", (context) => context.json(describeCalendar(getUsername(context))))
    .post("/", readBody(saveSchema), async (context) => {
      const username = getUsername(context);
      const { link, isShared } = context.req.valid("json");
      await calendars.save(username, link, isShared);
      return context.json(describeCalendar(username));
    })
    .delete("/", (context) => {
      const username = getUsername(context);
      calendars.remove(username);
      return context.json(describeCalendar(username));
    });
}
