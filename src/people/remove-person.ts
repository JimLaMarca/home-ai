import type { UserStore } from "../auth/users.ts";
import type { PersonalCalendars } from "../calendars/personal-calendars.ts";

/**
 * Removes someone's account, and the calendar they added. The People page and `npm run user` both use this.
 *
 * @throws UserError if there's no such account
 */
export async function removePerson(users: UserStore, calendars: PersonalCalendars, username: string): Promise<void> {
  await users.remove(username);
  calendars.remove(username);
}
