import { z } from "zod";
import { defineTool, type ToolDefinition } from "../harness/define-tool.ts";
import { MAX_FORECAST_DAYS, type WeatherReader } from "../shared/weather-reader.ts";

const FAILURE = "Couldn't look up the weather";

/**
 * read_weather and read_weather_alerts: the forecast and the official alerts for home.
 *
 * @param getNow the current time (tests pass a fixed one)
 */
export function createWeatherTools(weather: WeatherReader, getNow = () => new Date()): ToolDefinition[] {
  return [
    defineTool({
      name: "read_weather",
      description:
        "Read the weather forecast for home: a summary, then each day with high and low, rain and snow amounts, the chance, the hours it's expected, and strong wind. " +
        `It goes up to ${MAX_FORECAST_DAYS} days ahead. For "when will it rain or snow next", ask for all ${MAX_FORECAST_DAYS}. Severe weather alerts aren't in it.`,
      access: "everyone",
      haiku: "weather",
      changesThings: false,
      jobLabel: "weather",
      failure: FAILURE,
      input: {
        days: z.number().int().min(1).max(MAX_FORECAST_DAYS).default(7).describe("How many days, starting with today"),
      },
      run: ({ days }, signal) => weather.readForecast(days, signal),
    }),
    defineTool({
      name: "read_weather_alerts",
      description:
        "Read the official severe weather alerts for home, like flood watches and storm warnings, with their times.",
      access: "everyone",
      haiku: "weather",
      changesThings: false,
      jobLabel: "severe weather alerts",
      failure: FAILURE,
      input: {},
      async run(_input, signal) {
        const alerts = await weather.readAlerts(getNow(), signal);
        if (alerts.length === 0) return "There are no severe weather alerts.";
        return { text: alerts.map(({ text }) => `- ${text}`).join("\n"), found: alerts.map(({ name }) => name) };
      },
    }),
  ];
}
