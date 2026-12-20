import assert from "node:assert/strict";
import { test } from "node:test";
import { describeTime, getSystemTimeZone, TimeZoneError } from "../../src/server/tools/get-time.ts";

const winter = new Date("2026-01-15T17:30:00Z");
const summer = new Date("2026-07-15T17:30:00Z");

test("formats a named zone, including daylight saving", () => {
  const jan = describeTime(winter, "America/New_York");
  assert.equal(jan.utcOffset, "-05:00");
  assert.match(jan.local, /January 15, 2026 at 12:30:00 PM EST/);
  assert.equal(jan.utc, "2026-01-15T17:30:00.000Z");

  assert.equal(describeTime(summer, "America/New_York").utcOffset, "-04:00");
});

test("handles UTC and zones with odd offsets", () => {
  assert.equal(describeTime(winter, "UTC").utcOffset, "+00:00");
  assert.equal(describeTime(winter, "Asia/Kolkata").utcOffset, "+05:30");
  assert.match(describeTime(winter, "Asia/Tokyo").local, /January 16, 2026 at 2:30:00 AM/);
});

test("defaults to the system zone", () => {
  assert.equal(describeTime(winter).timeZone, getSystemTimeZone());
});

test("rejects unknown zones", () => {
  assert.throws(() => describeTime(winter, "Mars/Olympus_Mons"), TimeZoneError);
  assert.throws(() => describeTime(winter, "EST5EDT; rm -rf /"), TimeZoneError);
});
