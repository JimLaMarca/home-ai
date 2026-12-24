import assert from "node:assert/strict";
import { test } from "node:test";
import type { PersonalCalendars } from "../../../../src/calendars/personal-calendars.ts";
import { choosePeoplesCalendars } from "../../jobs/index.ts";
import { buildSampleJob } from "./sample-job.ts";

test("only a text to one person can use the calendar they keep to themselves", async () => {
  const askedFor: (string | null)[] = [];
  const calendars = {
    readVisibleTo: async (username: string | null) => (askedFor.push(username), []),
  } as unknown as PersonalCalendars;
  await choosePeoplesCalendars(buildSampleJob({ sendTo: ["Jim"] }), calendars).readCalendars();
  await choosePeoplesCalendars(buildSampleJob({ sendTo: ["Jim", "Dani"] }), calendars).readCalendars();
  assert.deepEqual(askedFor, ["jim", null]);
});
