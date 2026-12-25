import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, afterEach, test } from "node:test";
import { config } from "../../config.ts";
import { ToolRegistry } from "../../harness/registry.ts";
import { findDay } from "../../jobs/find-day.ts";
import { PersonalCalendars } from "../../../../src/calendars/personal-calendars.ts";
import { startJobs } from "../../jobs/index.ts";
import { JobStore, PageStore, ProgressStore } from "../../jobs/job-files.ts";
import type { Job } from "../../jobs/job.ts";
import { Scheduler } from "../../jobs/scheduler.ts";
import { buildSampleJob } from "./sample-job.ts";
import { listSamplePeople, samplePeople } from "./sample-people.ts";

/**
 * A time on Monday, December 28, 2026
 */
const monday = (hours: number, minutes = 0) => new Date(2026, 11, 28, hours, minutes);

let folder = "";
let now = monday(6);
let sent: string[] = [];
let failFor = "";
let modelWorks = true;
let lastMessage = "";
let written: Job[] = [];
let jobs: JobStore;

beforeEach(() => {
  folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-jobs-"));
  [now, sent, failFor, written] = [monday(6), [], "", []];
  modelWorks = true;
  jobs = new JobStore(folder);
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/**
 * The weekly briefing, set up the Friday before.
 */
function saveBriefing(changes: Partial<Job> = {}): void {
  jobs.save(buildSampleJob({ scheduledAt: new Date(2026, 11, 25).getTime(), ...changes }));
}

/**
 * Checks for due jobs at a given time, with a new scheduler each time, as if home-ai had restarted.
 */
async function checkAt(time: Date): Promise<void> {
  now = time;
  const scheduler = new Scheduler({
    jobs,
    progress: new ProgressStore(folder),
    pages: new PageStore(folder),
    listPeople: listSamplePeople,
    getNow: () => now,
    write: async (job) => {
      assert.equal(scheduler.isBusy, true, "an update waits for this");
      written.push(job);
      if (!modelWorks) throw new Error("the model is off, for this test");
      return { text: "the message", pages: { "example.com": { readAt: now.getTime(), lines: ["a"] } } };
    },
    sendText: async (address, message) => {
      if (address === failFor) throw new Error("the test's own failure");
      sent.push(address);
      lastMessage = message;
    },
  });
  await scheduler.check();
  assert.equal(scheduler.isBusy, false);
}

test("the briefing goes out once, on Monday at 7", async () => {
  saveBriefing();
  await checkAt(monday(6, 59));
  assert.equal(sent.length, 0);
  await checkAt(monday(7));
  await checkAt(monday(7, 1));
  await checkAt(monday(10));
  await checkAt(new Date(2026, 11, 29, 7));
  assert.deepEqual(sent, ["+12075550123"]);
  await checkAt(new Date(2027, 0, 4, 7));
  assert.equal(sent.length, 2, "and again the next Monday");
});

test("after sleeping, it still goes out within 4 hours, but not later", async () => {
  saveBriefing();
  await checkAt(monday(11, 1));
  assert.equal(sent.length, 0);
  await checkAt(monday(10, 30));
  assert.equal(sent.length, 1);
});

test("a job set up after its time today waits for the next one", async () => {
  saveBriefing({ scheduledAt: monday(8).getTime() });
  await checkAt(monday(8, 1));
  assert.equal(sent.length, 0);
});

test("when one text fails, only that person gets another try, up to 3", async () => {
  saveBriefing({ sendTo: ["Jim", "Dani"] });
  failFor = "+12075550124";
  await checkAt(monday(7));
  await checkAt(monday(7, 1));
  assert.equal(written.length, 1, "it waits a bit before trying again");
  for (const minutes of [6, 12, 18, 24]) await checkAt(monday(7, minutes));
  assert.equal(written.length, 3);
  assert.deepEqual(sent, ["+12075550123"], "Jim gets it once");
});

test("send it now works any day, once, and doesn't replace the scheduled one", async () => {
  saveBriefing({ sendNowAt: monday(6, 30).getTime() });
  await checkAt(monday(6, 30));
  await checkAt(monday(6, 31));
  assert.equal(sent.length, 1);
  await checkAt(monday(7));
  assert.equal(sent.length, 2);
  jobs.save({ ...jobs.find("weekly briefing")!, sendNowAt: monday(9).getTime() });
  await checkAt(monday(9));
  await checkAt(monday(9, 1));
  assert.equal(sent.length, 3);
});

test("a next-time-only note is in one message, and stays if nothing went out", async () => {
  saveBriefing({ nextTimeOnly: [{ text: "Trash day moved", addedAt: monday(5).getTime() }] });
  failFor = "+12075550123";
  await checkAt(monday(7));
  failFor = "";
  await checkAt(monday(7, 6));
  await checkAt(new Date(2027, 0, 4, 7));
  assert.deepEqual(
    written.map((job) => job.nextTimeOnly.length),
    [1, 1, 0],
  );
});

test("someone who isn't in the setting never gets a text", async () => {
  saveBriefing({ sendTo: ["Stranger"] });
  await checkAt(monday(7));
  assert.equal(sent.length, 0);
});

test("a one-time text goes out once, on its date", async () => {
  saveBriefing({ days: [], date: "2026-12-29" });
  await checkAt(monday(7));
  assert.equal(sent.length, 0);
  await checkAt(new Date(2026, 11, 29, 7));
  await checkAt(new Date(2027, 0, 5, 7));
  assert.equal(sent.length, 1);
});

test("when the model doesn't work it tries again, and the third time says so", async () => {
  saveBriefing({ nextTimeOnly: [{ text: "Trash day moved", addedAt: monday(5).getTime() }] });
  modelWorks = false;
  for (const minutes of [0, 6]) await checkAt(monday(7, minutes));
  assert.equal(sent.length, 0);
  for (const minutes of [12, 18]) await checkAt(monday(7, minutes));
  assert.equal(sent.length, 1);
  assert.match(lastMessage, /couldn't write this one/);
  modelWorks = true;
  await checkAt(new Date(2027, 0, 4, 7));
  assert.equal(written.at(-1)!.nextTimeOnly.length, 1, "the note wasn't used yet");
});

test("days are worked out the way people say them", () => {
  const thursday = new Date(2026, 11, 24, 9);
  for (const [text, expected] of [
    ["today", "2026-12-24"],
    ["Tomorrow", "2026-12-25"],
    ["Friday", "2026-12-25"],
    ["this Monday", "2026-12-28"],
    ["next Friday", "2027-01-01"],
    ["next Sunday", "2027-01-03"],
    ["2027-02-03", "2027-02-03"],
    ["2027-02-31", null],
    ["someday", null],
  ] as const)
    assert.equal(findDay(text, thursday), expected, text);
  assert.equal(
    findDay("next Monday", new Date(2026, 11, 27, 9)),
    "2026-12-28",
    "on a Sunday, next week starts tomorrow",
  );
});

test("a fresh install starts with no jobs", () => {
  const scheduler = startJobs({
    tools: new ToolRegistry(),
    calendars: new PersonalCalendars(path.join(folder, "calendars.json")),
    config: { ...config, jobsFolder: folder },
    listPeople: listSamplePeople,
  });
  scheduler.stop();
  assert.deepEqual(new JobStore(folder).list(), []);
});

test("pages are remembered once everyone has the text", async () => {
  const pages = new PageStore(folder);
  saveBriefing({ sendTo: ["Jim", "Dani"] });
  failFor = samplePeople[1]!.address;
  await checkAt(monday(7));
  assert.deepEqual(pages.get("Weekly briefing", now), {}, "Dani's text still needs what's new");
  failFor = "";
  await checkAt(monday(7, 30));
  assert.equal(pages.get("weekly briefing", now)["example.com"]?.readAt, monday(7, 30).getTime());
});

test("pages are deleted after 8 days, or with their job", async () => {
  const pages = new PageStore(folder);
  const file = path.join(folder, "jobs-pages.json");
  const remember = () =>
    pages.save("Weekly briefing", { "example.com": { readAt: monday(7).getTime(), lines: ["a"] } });
  const daysLater = (days: number) => new Date(2026, 11, 28 + days, 6);
  saveBriefing({ scheduledAt: monday(8).getTime() });
  remember();
  await checkAt(daysLater(7));
  assert.ok(pages.get("Weekly briefing", daysLater(7))["example.com"], "next week's text still needs it");
  assert.deepEqual(pages.get("Weekly briefing", daysLater(9)), {});

  jobs.remove("Weekly briefing");
  await checkAt(daysLater(7));
  assert.equal(existsSync(file), false, "gone with the job");

  jobs.save(buildSampleJob({ days: ["Friday"], scheduledAt: daysLater(9).getTime() }));
  remember();
  await checkAt(daysLater(9));
  assert.equal(existsSync(file), false, "too old");
});
