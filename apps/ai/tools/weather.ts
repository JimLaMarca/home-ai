import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { MAX_FORECAST_DAYS, WeatherReader } from "../shared/weather-reader.ts";

export const FORECAST_DESCRIPTION =
  "Read the weather forecast for home: a summary, then each day with high and low, rain and snow amounts, the chance, the hours it's expected, and strong wind. " +
  `It goes up to ${MAX_FORECAST_DAYS} days ahead. For "when will it rain or snow next", ask for all ${MAX_FORECAST_DAYS}. Severe weather alerts aren't in it.`;
export const ALERTS_DESCRIPTION =
  "Read the official severe weather alerts for home, like flood watches and storm warnings, with their times.";

/**
 * read_weather and read_weather_alerts: the forecast and the official alerts for home.
 *
 * @param server the MCP server to add the tools to
 * @param weather where the weather comes from (tests pass a pretend one)
 */
export function registerWeather(
  server: McpServer,
  weather = new WeatherReader({ location: process.env.HOME_AI_WEATHER_LOCATION ?? "" }),
): void {
  server.registerTool(
    "read_weather",
    {
      description: FORECAST_DESCRIPTION,
      annotations: { readOnlyHint: true },
      inputSchema: {
        days: z.number().int().min(1).max(MAX_FORECAST_DAYS).default(7).describe("How many days, starting with today"),
      },
    },
    async ({ days }, { signal }) => respond(() => weather.readForecast(days, signal)),
  );

  server.registerTool(
    "read_weather_alerts",
    { description: ALERTS_DESCRIPTION, annotations: { readOnlyHint: true }, inputSchema: {} },
    async (_input, { signal }) =>
      respond(async () => {
        const alerts = await weather.readAlerts(new Date(), signal);
        return alerts.length > 0
          ? alerts.map(({ text }) => `- ${text}`).join("\n")
          : "There are no severe weather alerts.";
      }),
  );
}

/**
 * Runs a tool's work and turns the result, or the failure, into an MCP reply.
 */
async function respond(work: () => Promise<string>) {
  try {
    return { content: [{ type: "text" as const, text: await work() }] };
  } catch (error) {
    return {
      content: [{ type: "text" as const, text: `Couldn't look up the weather: ${(error as Error).message}` }],
      isError: true,
    };
  }
}
