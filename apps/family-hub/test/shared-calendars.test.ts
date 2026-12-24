import assert from "node:assert/strict";
import { test } from "node:test";
import type { CalendarEvent, PersonCalendar } from "../../../src/calendars/calendar-event.ts";
import type { PersonalCalendars } from "../../../src/calendars/personal-calendars.ts";
import { addSharedCalendars } from "../shared-calendars.ts";

const now = new Date(2027, 1, 1, 9);
const createEvent = (title: string, day: string): CalendarEvent => ({
  id: title,
  title,
  start_ts: day,
  end_ts: `${day.slice(0, 8)}${String(Number(day.slice(8)) + 1).padStart(2, "0")}`,
  all_day: 1,
  location: "",
  description: "",
});
const family = {
  status: { ok: true },
  events: [createEvent("Family dinner", "2027-02-03")],
  window: { from: "2027-01-01", to: "2028-01-01" },
};

type Block = { status: object; window: object; events: { title: string; label?: string; id: string }[] };

/**
 * Only answers for shared calendars, like the real one does without a username.
 */
function shareCalendars(...people: PersonCalendar[]): PersonalCalendars {
  return {
    readVisibleTo: async (username: string | null) => (assert.equal(username, null), people),
  } as unknown as PersonalCalendars;
}
const jim = {
  username: "jim",
  isShared: true,
  isBehind: false,
  events: [
    createEvent("Family dinner", "2027-02-03"),
    createEvent("Golf", "2027-02-02"),
    createEvent("Later", "2027-03-20"),
    createEvent("Before", "2027-01-20"),
  ],
};
const dani = {
  ...jim,
  username: "dani",
  events: [createEvent("Golf", "2027-02-02"), createEvent("Yoga", "2027-02-04")],
};

test("shared calendars show up in order with their owner's name, without copies", async () => {
  const home = (await addSharedCalendars(
    { todos: 1, calendar: family },
    new URL("http://hub/api/hub"),
    shareCalendars(jim, dani),
    now,
  )) as { todos: number; calendar: Block };
  assert.deepEqual(
    home.calendar.events.map(({ title, label }) => [title, label]),
    [
      ["Golf", "Jim"],
      ["Family dinner", undefined],
      ["Yoga", "Dani"],
    ],
  );
  assert.equal(home.todos, 1);
  assert.deepEqual(home.calendar.window, family.window);

  const page = (await addSharedCalendars(
    family,
    new URL("http://hub/api/calendar?days=400&past=45"),
    shareCalendars(jim),
    now,
  )) as Block;
  assert.deepEqual(
    page.events.map(({ title }) => title),
    ["Before", "Golf", "Family dinner", "Later"],
  );
});

test("holidays have their own label, and one that's on the family calendar shows once", async () => {
  const holidays = {
    ...jim,
    username: null,
    events: [createEvent("Family dinner", "2027-02-03"), createEvent("Groundhog Day", "2027-02-02")],
  };
  const page = (await addSharedCalendars(
    family,
    new URL("http://hub/api/calendar?days=400&past=45"),
    shareCalendars(holidays),
    now,
  )) as Block;
  assert.deepEqual(
    page.events.map(({ title, label }) => [title, label]),
    [
      ["Groundhog Day", "Holidays"],
      ["Family dinner", undefined],
    ],
  );
});

test("nothing changes when nobody shares, and an old calendar is pointed out", async () => {
  const url = new URL("http://hub/api/calendar?days=400&past=45");
  assert.equal(await addSharedCalendars(family, url, shareCalendars(), now), family);
  assert.deepEqual(
    ((await addSharedCalendars(family, url, shareCalendars({ ...jim, isBehind: true }), now)) as Block).status,
    { ok: true, degraded: true },
  );
  const noFamilyCalendar = { ...family, events: [], status: { ok: false, error: "not configured" } };
  assert.deepEqual(((await addSharedCalendars(noFamilyCalendar, url, shareCalendars(jim), now)) as Block).status, {
    ok: true,
  });
});
