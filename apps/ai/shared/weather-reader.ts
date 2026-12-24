import { describeWeatherCode } from "../../../src/weather/weather-codes.ts";
import {
  describeAlert,
  describeDay,
  describeForecast,
  type ForecastDay,
  type WeatherAlert,
} from "./describe-weather.ts";

const REPLY_TIMEOUT_MS = 15_000;
export const MAX_FORECAST_DAYS = 14;
const WET_INCHES = 0.01;

export type WeatherReaderOptions = {
  /**
   * Like "40.71,-74.01", already rounded, or "" if it isn't set
   */
  location: string;
  forecastUrl?: string; // tests use pretend ones
  alertsUrl?: string;
};

/**
 * Open-Meteo's forecast. The last days can have gaps.
 */
type ForecastReply = {
  daily: {
    time: string[];
    weather_code: (number | null)[];
    temperature_2m_max: (number | null)[];
    temperature_2m_min: (number | null)[];
    precipitation_probability_max: (number | null)[];
    rain_sum: (number | null)[];
    showers_sum: (number | null)[];
    snowfall_sum: (number | null)[];
    wind_gusts_10m_max: (number | null)[];
  };
  hourly: { precipitation: (number | null)[] };
};

/**
 * Looks up the weather for home. Both services are free and need no account.
 */
export class WeatherReader {
  #location: string;
  #forecastUrl: string;
  #alertsUrl: string;

  constructor({
    location,
    forecastUrl = "https://api.open-meteo.com/v1/forecast",
    alertsUrl = "https://api.weather.gov/alerts/active",
  }: WeatherReaderOptions) {
    this.#location = location;
    this.#forecastUrl = forecastUrl;
    this.#alertsUrl = alertsUrl;
  }

  /**
   * Writes out the forecast from Open-Meteo: a summary, then each day.
   *
   * @param days how many, starting with today
   * @throws if there's no location, or the forecast can't be read
   */
  async readForecast(days: number, signal: AbortSignal): Promise<string> {
    const [latitude = "", longitude = ""] = this.#getLocation().split(",");
    const query = new URLSearchParams({
      latitude,
      longitude,
      timezone: "auto",
      daily:
        "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,rain_sum,showers_sum,snowfall_sum,wind_gusts_10m_max",
      hourly: "precipitation",
      temperature_unit: "fahrenheit",
      precipitation_unit: "inch",
      wind_speed_unit: "mph",
      forecast_days: String(Math.min(days, MAX_FORECAST_DAYS) + 1), // one more, for the last hour of the last day
    });
    const forecast = readDays(await requestJson<ForecastReply>(`${this.#forecastUrl}?${query}`, signal)).slice(0, days);
    if (forecast.length === 0) throw new Error("there's no forecast right now");
    return [describeForecast(forecast), "Each day:", ...forecast.map((day) => `- ${describeDay(day)}`)].join("\n");
  }

  /**
   * Looks up the official alerts from the US National Weather Service, which only covers the US.
   *
   * @returns each alert's name, and how it reads with its times
   * @throws if there's no location, or the alerts can't be read
   */
  async readAlerts(now: Date, signal: AbortSignal): Promise<{ name: string; text: string }[]> {
    const { features } = await requestJson<{ features: { properties: WeatherAlert }[] }>(
      `${this.#alertsUrl}?status=actual&point=${this.#getLocation()}`,
      signal,
    );
    const alerts = new Map(features.map(({ properties }) => [describeAlert(properties, now), properties.event])); // the same one can come twice
    return [...alerts].map(([text, name]) => ({ name, text }));
  }

  #getLocation(): string {
    if (!this.#location) throw new Error("HOME_AI_WEATHER_LOCATION isn't set in the .env file");
    return this.#location;
  }
}

async function requestJson<Reply>(url: string, signal: AbortSignal): Promise<Reply> {
  // The National Weather Service wants every program to say what it is.
  const response = await fetch(url, {
    headers: { "user-agent": "home-ai", accept: "application/json" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(REPLY_TIMEOUT_MS)]),
  });
  if (!response.ok) throw new Error(`the weather service answered with an error (${response.status})`);
  return (await response.json()) as Reply;
}

function readDays({ daily, hourly }: ForecastReply): ForecastDay[] {
  return daily.time.flatMap((date, index) => {
    const [code, high, low] = [
      daily.weather_code[index],
      daily.temperature_2m_max[index],
      daily.temperature_2m_min[index],
    ];
    if (code == null || high == null || low == null) return [];
    // Each number is for the hour before it, so a day's hours are 1 to 24.
    const wetHours = Array.from({ length: 24 }, (_, hour) => hour + 1).filter(
      (hour) => (hourly.precipitation[index * 24 + hour] ?? 0) >= WET_INCHES,
    );
    return [
      {
        date,
        isToday: index === 0,
        conditions: describeWeatherCode(code),
        high,
        low,
        chance: daily.precipitation_probability_max[index] ?? null,
        rainInches: (daily.rain_sum[index] ?? 0) + (daily.showers_sum[index] ?? 0),
        snowInches: daily.snowfall_sum[index] ?? 0,
        gusts: daily.wind_gusts_10m_max[index] ?? 0,
        wetHours: wetHours.length > 0 ? { from: wetHours[0]! - 1, to: wetHours.at(-1)! } : null,
      },
    ];
  });
}
