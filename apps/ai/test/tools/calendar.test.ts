import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { CalendarReader } from "../../shared/calendar-reader.ts";
import { toLocalTool } from "../../harness/define-tool.ts";
import { ToolRegistry } from "../../harness/registry.ts";
import { createCalendarTools } from "../../tools/calendar.ts";

const now = new Date(2026, 11, 24, 9);
const createEvent = (title: string, daysFromNow: number, fromHour: number, toHour: number) => {
  const at = (hour: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysFromNow, hour).toISOString();
  return { title, start_ts: at(fromHour), end_ts: at(toHour), all_day: 0, location: null };
};
let events: ReturnType<typeof createEvent>[] = [];
let isUpdating = true;
let requestedPath = "";
let server: http.Server;
let url = "";

before(async () => {
  server = http.createServer((request, response) => {
    requestedPath = request.url!;
    response.end(JSON.stringify({ events, status: { ok: isUpdating } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const readEvents = async (days: number, search = "") =>
  (await new CalendarReader(url).readEvents({ days, search }, now, AbortSignal.timeout(5000))).text;

test("further ahead, events and conflicts get their date", async () => {
  events = [createEvent("Dentist", 12, 15, 16), createEvent("Swim", 12, 15, 17)];
  assert.equal(await readEvents(30, "DENTIST"), "- Tue, Jan 5, 3 PM-4 PM: Dentist");
  assert.equal(requestedPath, "/api/calendar?days=29&past=0", "today is one of the days");
  assert.equal(
    (await new CalendarReader(url).readConflicts(30, now, AbortSignal.timeout(5000))).text,
    "- Tue, Jan 5: Dentist (3 PM-4 PM) and Swim (3 PM-5 PM)",
  );
  assert.equal(await readEvents(30, "piano"), 'Nothing on the calendar with "piano" for the next 30 days.');
});

test("a long list is kept short, and says so", async () => {
  events = Array.from({ length: 10 }, (_, week) => createEvent("Piano", 1 + week * 7, 15, 16));
  assert.match(await readEvents(365), /^- Fri, Dec 25, .*Fri, Jan 29 and 4 more days, 3 PM-4 PM: Piano$/);
  events = Array.from({ length: 105 }, (_, index) => createEvent(`Event ${index}`, 1, 15, 16));
  assert.match(await readEvents(365), /Event 99\n\(5 more\. Ask for fewer days/);
});

test("chat gets today's date with the events, and a plain message when it doesn't work", async () => {
  const tools = new ToolRegistry().with(createCalendarTools(new CalendarReader(url)).map(toLocalTool));
  const callTool = (name: string, input = {}) => tools.callTool(name, input, AbortSignal.timeout(5000));
  events = [];
  assert.match(
    (await callTool("read_calendar")).text,
    /^Today is \w+day, .*\.\nNothing on the calendar for the next 7 days\.$/,
  );
  assert.match(
    (await callTool("read_calendar", { search: "dentist" })).text,
    /for the next 365 days/,
    "a search looks at everything",
  );
  assert.match((await callTool("find_calendar_conflicts")).text, /No conflicts in the next 7 days/);
  isUpdating = false;
  assert.deepEqual(await callTool("read_calendar"), {
    ok: false,
    text: "Couldn't read the calendar: the calendar isn't updating",
  });
  isUpdating = true;
  assert.match((await callTool("read_calendar", { days: 0 })).text, /^Couldn't read the calendar/, "a wrong input");
});

test("people's calendars are added to the family one, and say whose they are", async () => {
  const createPerson = (username: string, title: string, isBehind = false) => ({
    username,
    isShared: true,
    isBehind,
    events: [{ ...createEvent(title, 1, 15, 16), id: title, all_day: 0 as const, location: "", description: "" }],
  });
  events = [createEvent("Swim", 1, 15, 17)];
  const people = [createPerson("jim", "Golf"), createPerson("dani", "Swim class", true)];
  const calendar = new CalendarReader(url, { readCalendars: async () => people, username: "jim" });
  const { text, names } = await calendar.readEvents({ days: 7, search: "" }, now, AbortSignal.timeout(5000));
  assert.equal(
    text,
    "- Fri, 3 PM-5 PM: Swim\n- Fri, 3 PM-4 PM: Golf [your own calendar]\n- Fri, 3 PM-4 PM: Swim class [Dani's calendar]\n" +
      "(Couldn't check Dani's calendar, so events on it may be missing.)",
  );
  assert.deepEqual(names, ["Swim", "Golf", "Swim class"]);
  assert.match((await calendar.readConflicts(7, now, AbortSignal.timeout(5000))).text, /Golf \[your own calendar\]/);

  isUpdating = false;
  const conflicts = await calendar.readConflicts(7, now, AbortSignal.timeout(5000));
  assert.match(conflicts.text, /Golf.*\n\(Couldn't check the family calendar, so/s);
  assert.deepEqual(conflicts.unchecked, ["the family calendar", "Dani's calendar"]);
  isUpdating = true;
});
