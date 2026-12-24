import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { cleanCalendarLink, downloadCalendar } from "../../src/calendars/download-calendar.ts";
import { PersonalCalendars } from "../../src/calendars/personal-calendars.ts";

const MINUTE_MS = 60_000;
let folder = "";
let now = new Date(2027, 1, 1, 9);
let calendars: PersonalCalendars;
let isDown = false;
let downloads = 0;

/**
 * A pretend calendar with one event, named after the link.
 */
async function download(link: string): Promise<string> {
  downloads++;
  if (isDown) throw new Error("down");
  if (link.includes("page")) return "<html>";
  return `BEGIN:VCALENDAR\r\nX-WR-CALNAME:Calendar of ${new URL(link).hostname}\r\nBEGIN:VEVENT\r\nUID:a\r\nSUMMARY:From ${new URL(link).hostname}\r\nDTSTART:20270203T150000Z\r\nDTEND:20270203T160000Z\r\nEND:VEVENT\r\nEND:VCALENDAR`;
}

beforeEach(() => {
  folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-calendars-"));
  now = new Date(2027, 1, 1, 9);
  isDown = false;
  downloads = 0;
  calendars = openCalendars();
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const openCalendars = () =>
  new PersonalCalendars(path.join(folder, "personal-calendars.json"), {
    download,
    getNow: () => now,
    maxWaitMs: 50,
    familyLink: "https://family.example/a.ics",
  });
const listTitles = async (username: string | null) =>
  (await calendars.readVisibleTo(username)).flatMap(({ events }) => events.map(({ title }) => title));

test("your calendar is only for you until you share it", async () => {
  await calendars.save("jim", "https://jim.example/secret.ics", false);
  await calendars.save("dani", "webcal://dani.example/secret.ics", false);
  assert.deepEqual(await listTitles("jim"), ["From jim.example"]);
  assert.deepEqual(await listTitles("dani"), ["From dani.example"]);
  assert.deepEqual(await listTitles("constructor"), []);
  assert.deepEqual(await listTitles(null), []);

  await calendars.save("dani", "", true);
  assert.deepEqual(calendars.getSettings("dani"), { name: "Calendar of dani.example", isShared: true });
  assert.deepEqual(await listTitles("jim"), ["From jim.example", "From dani.example"]);
  assert.deepEqual(await listTitles(null), ["From dani.example"]);
  await calendars.save("dani", "", false);
  assert.deepEqual(await listTitles(null), []);
  assert.equal(downloads, 2, "sharing doesn't need the link again");

  calendars.remove("dani");
  assert.deepEqual(await listTitles("dani"), []);
  assert.equal(calendars.getSettings("dani"), null);
  assert.ok(
    !readFileSync(path.join(folder, "personal-calendars.json"), "utf8").includes("dani"),
    "the link is gone too",
  );
  assert.equal(statSync(path.join(folder, "personal-calendars.json")).mode & 0o777, 0o600);
});

test("a link that doesn't work is never saved", async () => {
  await assert.rejects(calendars.save("jim", "https://jim.example/page", true), /isn't a calendar/);
  await assert.rejects(calendars.save("jim", "", true), /isn't a calendar link/);
  await assert.rejects(calendars.save("jim", "webcal://family.example/a.ics", true), /That's the family calendar/);
  assert.equal(existsSync(path.join(folder, "personal-calendars.json")), false);
});

test("it updates in the background, and says when it's behind", async () => {
  await calendars.save("jim", "https://jim.example/a.ics", false);
  await listTitles("jim");
  assert.equal(downloads, 1);
  now = new Date(now.getTime() + 6 * MINUTE_MS);
  isDown = true;
  await listTitles("jim");
  await listTitles("jim");
  assert.equal(downloads, 2, "one try a minute when it's down");
  assert.equal((await calendars.readVisibleTo("jim"))[0]!.isBehind, false);
  now = new Date(now.getTime() + 60 * MINUTE_MS);
  const [behind] = await calendars.readVisibleTo("jim");
  assert.equal(behind!.isBehind, true);
  assert.equal(behind!.events.length, 1, "keeps the events it had");

  calendars = openCalendars(); // home-ai restarted while it's down
  assert.deepEqual(await calendars.readVisibleTo("jim"), [
    { username: "jim", isShared: false, events: [], isBehind: true },
  ]);
});

test("everyone gets the holidays, and they're only checked once a day", async () => {
  calendars = new PersonalCalendars(path.join(folder, "personal-calendars.json"), {
    download,
    getNow: () => now,
    maxWaitMs: 50,
    holidaysLink: "https://holidays.example/a.ics",
  });
  await calendars.save("jim", "https://jim.example/a.ics", false);
  assert.deepEqual(await listTitles("jim"), ["From jim.example", "From holidays.example"]);
  assert.deepEqual(await listTitles(null), ["From holidays.example"]);
  now = new Date(now.getTime() + 23 * 60 * MINUTE_MS);
  downloads = 0;
  assert.equal((await calendars.readVisibleTo(null))[0]!.isBehind, false);
  assert.equal(downloads, 0);
});

test("links are checked, and errors never have the link in them", async () => {
  assert.equal(cleanCalendarLink(" webcal://p01.example.com/a "), "https://p01.example.com/a");
  for (const link of ["http://example.com/a.ics", "file:///etc/passwd", "hello", ""])
    assert.throws(() => cleanCalendarLink(link), /isn't a calendar link/);
  assert.throws(() => cleanCalendarLink("https://calendar.google.com/calendar/embed?src=x"), /Secret address/);
  // Addresses on this computer and the home network are refused before anything is sent.
  for (const host of ["127.0.0.1:8137", "192.168.1.1", "localhost"]) {
    await assert.rejects(
      downloadCalendar(`https://${host}/secret`),
      (error: Error) => /Couldn't reach/.test(error.message) && !error.message.includes("secret"),
    );
  }
});
