import assert from "node:assert/strict";
import { test } from "node:test";
import { roundLocation } from "../../../src/config.ts";
import { buildHubSettings } from "../hub-settings.ts";

const LINK = "https://calendar.google.com/calendar/ical/family/private-abc123/basic.ics";
const nothing = { calendarLink: "", hasWeather: false, hasRooms: false };

test("only what's set up gets a place on the screen", () => {
  const empty = JSON.parse(buildHubSettings(nothing));
  assert.deepEqual(empty, { port: 8138, calendars: [], panels: [] });

  const full = JSON.parse(buildHubSettings({ calendarLink: LINK, hasWeather: true, hasRooms: true }));
  assert.equal(full.calendars[0].url, LINK);
  assert.equal(full.calendars[0].kind, "ics");
  assert.equal(full.weather_base, full.climate_base);
  assert.deepEqual(
    full.panels.map((panel: { id: string }) => panel.id),
    ["weather", "climate"],
  );
});

test("a wrong calendar link is refused, and the message doesn't show it", () => {
  for (const calendarLink of [
    "private-abc123",
    "http://calendar.google.com/private-abc123/basic.ics",
    "https://calendar.google.com/calendar/u/0?cid=private-abc123",
  ]) {
    assert.throws(
      () => buildHubSettings({ ...nothing, calendarLink }),
      (error: Error) => error.message.includes("HOME_AI_FAMILY_CALENDAR_LINK") && !error.message.includes("abc123"),
    );
  }
});

test("the location is rounded before it goes anywhere", () => {
  assert.equal(roundLocation("40.712776, -74.005974"), "40.71,-74.01");
  assert.equal(roundLocation(" "), "");
  for (const wrong of ["Springfield", "40.7", "40.7,", "140,20", "1,2,3"])
    assert.throws(() => roundLocation(wrong), /latitude and longitude/, wrong);
});
