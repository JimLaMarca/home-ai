import assert from "node:assert/strict";
import { test } from "node:test";
import { describeAlert, describeDay, describeForecast, type ForecastDay } from "../../shared/describe-weather.ts";
import { WeatherReader } from "../../shared/weather-reader.ts";

const now = new Date(2026, 11, 28, 7);
const localTime = (day: number, hours: number) => new Date(2026, 11, day, hours).toISOString();
const buildDay = (changes: Partial<ForecastDay>): ForecastDay => ({
  ...{
    date: "2026-12-28",
    isToday: false,
    conditions: "Clear",
    high: 30,
    low: 20,
    chance: 0,
    rainInches: 0,
    snowInches: 0,
    gusts: 5,
    wetHours: null,
  },
  ...changes,
});

test("alerts say when", () => {
  const alert = {
    event: "Flood Watch",
    effective: localTime(28, 5),
    onset: localTime(28, 6),
    ends: localTime(28, 13),
    expires: localTime(28, 9),
  };
  assert.equal(describeAlert(alert, now), "Flood Watch: until Mon 1 PM");
  assert.equal(describeAlert({ ...alert, onset: localTime(28, 9) }, now), "Flood Watch: Mon 9 AM to 1 PM");
  assert.equal(describeAlert({ ...alert, ends: null }, now), "Flood Watch: until Mon 9 AM");
  assert.equal(
    describeAlert({ ...alert, onset: null, effective: null, ends: null, expires: null }, now),
    "Flood Watch",
  );
});

test("the summary says which days are wet, and how much snow there is", () => {
  const days = [
    buildDay({ isToday: true, conditions: "Rain", rainInches: 1 }),
    buildDay({ date: "2026-12-29", conditions: "Light drizzle" }),
    buildDay({ date: "2026-12-30", conditions: "Snow", snowInches: 4 }),
    buildDay({ date: "2026-12-31", conditions: "Rain", rainInches: 0.3, high: 41 }),
  ];
  assert.equal(
    describeForecast(days),
    "Rain today and Thu, Snow Wed (4 in). Highs 30 to 41, lows 20.",
    "a drizzle without any rain doesn't count",
  );
  assert.equal(describeForecast([buildDay({})]), "No rain or snow in the forecast. Highs 30, lows 20.");
});

test("a day says how much, how likely and when", () => {
  const rainyDay = buildDay({ conditions: "Rain", rainInches: 0.42, chance: 90, wetHours: { from: 0, to: 24 } });
  assert.equal(
    describeDay(rainyDay),
    "Mon, Dec 28: Rain, high 30, low 20. 0.42 in of rain, 90% chance, on and off all day.",
  );
});

test("without a location it says what to do", async () => {
  await assert.rejects(
    new WeatherReader({ location: "" }).readForecast(7, AbortSignal.timeout(1000)),
    /HOME_AI_WEATHER_LOCATION/,
  );
});
