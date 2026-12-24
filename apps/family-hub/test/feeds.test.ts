import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildHumidityFeed,
  buildRoomsFeed,
  findRoomSensors,
  getDewPoint,
  parseReading,
  type GoveeDevice,
} from "../feeds/govee.ts";
import { Refresher } from "../feeds/refresher.ts";
import { buildWeatherFeed, type Forecast } from "../feeds/weather.ts";
import { getMoon } from "../feeds/weather-words.ts";

const days = ["2026-12-23", "2026-12-24", "2026-12-25"];
const forecast: Forecast = {
  current: {
    time: "2026-12-24T14:45",
    temperature_2m: 40.5,
    apparent_temperature: 35,
    relative_humidity_2m: 60,
    dew_point_2m: 28,
    weather_code: 71,
    wind_speed_10m: 9,
    uv_index: 1.4,
  },
  // Each hour's "temperature" is its place in the list, so the chart is easy to check.
  hourly: {
    time: days.flatMap((day) =>
      Array.from({ length: 24 }, (_none, hour) => `${day}T${String(hour).padStart(2, "0")}:00`),
    ),
    temperature_2m: Array.from({ length: 72 }, (_none, index) => index),
  },
  daily: {
    time: days,
    weather_code: [0, 71, 3],
    temperature_2m_max: [50, 41, 38],
    temperature_2m_min: [30, 29, 25],
    sunrise: days.map((day) => `${day}T07:17`),
    sunset: days.map((day) => `${day}T16:33`),
  },
};
const readAt = Date.UTC(2026, 11, 24, 19, 45);

test("weather: today comes first, and the chart is centered on now", () => {
  const feed = buildWeatherFeed({ forecast, airQuality: { current: { us_aqi: 57 } } }, readAt);
  assert.equal(feed.conditions, "Light snow");
  assert.deepEqual([feed.fcHigh, feed.fcLow, feed.sunrise, feed.sunset], [41, 29, "07:17", "16:33"]);
  assert.deepEqual(
    feed.dailyForecast.map((day) => `${day.day} ${day.cond}`),
    ["Thu Light snow", "Fri Cloudy"],
  );
  assert.equal(feed.tempSeries.temps[feed.tempSeries.nowIndex], 24 + 14, "2 pm today");
  assert.equal(feed.tempSeries.temps.length, 25);
  assert.equal(feed.aqiCategory, "Moderate");
  assert.equal(feed.ts, readAt / 1000);
});

test("weather still works without the air quality", () => {
  const feed = buildWeatherFeed({ forecast, airQuality: null }, readAt);
  assert.equal(feed.aqi, null);
  assert.equal(feed.temp, 41, "whole degrees");
});

test("the moon matches the real sky", () => {
  assert.deepEqual(getMoon(new Date("2026-12-24T01:28:00Z")).phase, "Full Moon");
  assert.ok(getMoon(new Date("2026-12-24T01:28:00Z")).litPercent >= 99);
  assert.equal(getMoon(new Date("2026-08-12T17:37:00Z")).phase, "New Moon"); // a solar eclipse
});

// From the example in Govee's own docs.
const goveeAnswer = [
  { instance: "online", state: { value: true } },
  { instance: "carbonDioxideConcentration", state: { value: 1590 } },
  { instance: "sensorTemperature", state: { value: 79.52 } },
  { instance: "sensorHumidity", state: { value: 48.5 } },
];

test("Govee: only sensors are read, not lights and plugs", () => {
  const sensor: GoveeDevice = { sku: "H5140", device: "1", deviceName: "Bedroom", capabilities: goveeAnswer };
  const light: GoveeDevice = {
    sku: "H6000",
    device: "2",
    deviceName: "Lamp",
    capabilities: [{ instance: "powerSwitch" }],
  };
  assert.deepEqual(findRoomSensors([light, sensor]), [sensor]);
});

test("Govee: missing readings, and sensors that are offline or old, are marked", () => {
  const bedroom = parseReading("Bedroom", goveeAnswer);
  assert.deepEqual(bedroom, { name: "Bedroom", temperatureF: 79.52, humidity: 48.5, isOnline: true });
  const offline = parseReading("Attic", [
    { instance: "online", state: { value: false } },
    { instance: "sensorTemperature", state: { value: "" } },
  ]);
  assert.equal(offline.temperatureF, null);
  assert.deepEqual(
    buildRoomsFeed([bedroom, offline], 60).rooms.map((room) => room.stale),
    [false, true],
  );
  assert.equal(buildRoomsFeed([bedroom], 60 * 60).rooms[0]!.stale, true);
});

test("Govee: the indoor average leaves out outside and offline sensors", () => {
  const rooms = [
    { name: "Bedroom", temperatureF: 70, humidity: 40, isOnline: true },
    { name: "Office", temperatureF: 70, humidity: 50, isOnline: true },
    { name: "Outside", temperatureF: 20, humidity: 90, isOnline: true },
    { name: "Attic", temperatureF: 90, humidity: 10, isOnline: false },
  ];
  assert.equal(buildHumidityFeed(rooms).indoor_rh, 45);
  assert.ok(Math.abs(getDewPoint(70, 50) - 50.5) < 0.2);
  assert.deepEqual(buildHumidityFeed([]), { indoor_rh: null, indoor_dp: null });
});

test("a failed read keeps the last answer", async () => {
  let shouldFail = false;
  const refresher = new Refresher("Test", async () => {
    if (shouldFail) throw new Error("the test's own failure");
    return "good";
  });
  assert.equal(refresher.latest, null);
  await refresher.refresh();
  shouldFail = true;
  await refresher.refresh();
  assert.equal(refresher.latest!.data, "good");
});
