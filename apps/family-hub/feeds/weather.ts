import { describeWeatherCode } from "../../../src/weather/weather-codes.ts";
import { describeAirQuality, describeUv, getMoon } from "./weather-words.ts";

const HOURS_AROUND_NOW = 12;
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const REPLY_TIMEOUT_MS = 15_000;

export type Location = { latitude: string; longitude: string };

/**
 * The parts of Open-Meteo's forecast this uses. Times are local, like "2026-12-24T07:00".
 */
export type Forecast = {
  current: {
    time: string;
    temperature_2m: number;
    apparent_temperature: number;
    relative_humidity_2m: number;
    dew_point_2m: number;
    weather_code: number;
    wind_speed_10m: number;
    uv_index: number;
  };
  hourly: { time: string[]; temperature_2m: number[] };
  daily: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    sunrise: string[];
    sunset: string[];
  };
};
export type AirQuality = { current: { us_aqi: number | null } };

async function requestJson(url: string, query: Record<string, string>): Promise<unknown> {
  const response = await fetch(`${url}?${new URLSearchParams(query)}`, {
    signal: AbortSignal.timeout(REPLY_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Open-Meteo answered with an error (${response.status})`);
  return response.json();
}

/**
 * Asks Open-Meteo for the weather, which is free and needs no account. The air quality comes from a
 * second service of theirs, and the weather still works without it.
 */
export async function readWeather({
  latitude,
  longitude,
}: Location): Promise<{ forecast: Forecast; airQuality: AirQuality | null }> {
  const place = { latitude, longitude, timezone: "auto" };
  const [forecast, airQuality] = await Promise.all([
    requestJson("https://api.open-meteo.com/v1/forecast", {
      ...place,
      current:
        "temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,weather_code,wind_speed_10m,uv_index",
      hourly: "temperature_2m",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset",
      temperature_unit: "fahrenheit",
      wind_speed_unit: "mph",
      past_days: "1", // for the hours behind now on the chart
      forecast_days: "7",
    }),
    requestJson("https://air-quality-api.open-meteo.com/v1/air-quality", { ...place, current: "us_aqi" }).catch(
      () => null,
    ),
  ]);
  return { forecast: forecast as Forecast, airQuality: airQuality as AirQuality | null };
}

/**
 * Turns Open-Meteo's answer into what Family Hub's weather card reads. The names are Family Hub's,
 * from docs/weather-feed.md in its code.
 *
 * @param readAt when Open-Meteo answered, in milliseconds. Family Hub marks old weather as stale.
 */
export function buildWeatherFeed(
  { forecast, airQuality }: { forecast: Forecast; airQuality: AirQuality | null },
  readAt: number,
) {
  const { current, daily } = forecast;
  const today = daily.time.indexOf(current.time.slice(0, 10));
  if (today === -1) throw new Error("Open-Meteo's forecast doesn't include today");
  const aqi = airQuality?.current.us_aqi ?? null;
  const moon = getMoon(new Date(readAt));
  return {
    ts: Math.round(readAt / 1000),
    temp: Math.round(current.temperature_2m), // whole degrees, or the forecast doesn't fit its card
    tempUnit: "°F",
    conditions: describeWeatherCode(current.weather_code),
    feelsLike: Math.round(current.apparent_temperature),
    fcHigh: Math.round(daily.temperature_2m_max[today]!),
    fcLow: Math.round(daily.temperature_2m_min[today]!),
    uvIndex: Math.round(current.uv_index),
    uvDesc: describeUv(current.uv_index),
    aqi,
    aqiCategory: aqi === null ? null : describeAirQuality(aqi),
    humidity: current.relative_humidity_2m,
    dewPoint: current.dew_point_2m,
    windSpd: current.wind_speed_10m,
    windUnit: "mph",
    sunrise: daily.sunrise[today]!.slice(11, 16),
    sunset: daily.sunset[today]!.slice(11, 16),
    moonPhase: moon.phase,
    moonIllum: moon.litPercent,
    tempSeries: getTemperaturesAroundNow(forecast),
    dailyForecast: daily.time.slice(today).map((date, index) => ({
      day: DAY_NAMES[new Date(`${date}T12:00:00Z`).getUTCDay()],
      hi: Math.round(daily.temperature_2m_max[today + index]!),
      lo: Math.round(daily.temperature_2m_min[today + index]!),
      cond: describeWeatherCode(daily.weather_code[today + index]!),
    })),
  };
}

/**
 * The hourly temperatures for the chart, from 12 hours ago to 12 hours ahead.
 */
function getTemperaturesAroundNow({ current, hourly }: Forecast): { temps: number[]; nowIndex: number } {
  const thisHour = hourly.time.indexOf(`${current.time.slice(0, 13)}:00`);
  const start = Math.max(0, thisHour - HOURS_AROUND_NOW);
  return { temps: hourly.temperature_2m.slice(start, thisHour + HOURS_AROUND_NOW + 1), nowIndex: thisHour - start };
}
