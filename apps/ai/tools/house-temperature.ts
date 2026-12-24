import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { connectToFamilyHub, FAMILY_HUB_TOOL, FamilyHubError, type FamilyHub, type Room } from "./shared/family-hub.ts";

/**
 * read_house_temperature: the temperature and humidity in each room, from the Govee sensors on Family Hub.
 *
 * @param server the MCP server to add the tool to
 * @param familyHub the app with the readings (tests pass a pretend one)
 */
export function registerHouseTemperature(server: McpServer, familyHub: FamilyHub = connectToFamilyHub()): void {
  server.registerTool(
    "read_house_temperature",
    {
      description:
        "Read the temperature and humidity inside the house, for each room with a Govee sensor. For the weather outside, use read_weather.",
      annotations: { readOnlyHint: true },
      _meta: FAMILY_HUB_TOOL,
      inputSchema: {},
    },
    async () => {
      try {
        return {
          content: [{ type: "text" as const, text: (await familyHub.listRooms()).map(describeRoom).join("\n") }],
        };
      } catch (error) {
        const message =
          error instanceof FamilyHubError
            ? error.message
            : `Something went wrong with Family Hub: ${(error as Error).message}`;
        return { content: [{ type: "text" as const, text: message }], isError: true };
      }
    },
  );
}

/**
 * Writes out one room, like "- Kitchen: 68°F, 41% humidity".
 */
export function describeRoom({ name, temp_f: temperature, humidity, stale }: Room): string {
  const readings = [
    ...(temperature === null ? [] : [`${Math.round(temperature)}°F`]),
    ...(humidity === null ? [] : [`${Math.round(humidity)}% humidity`]),
  ];
  if (readings.length === 0) return `- ${name}: no reading, the sensor isn't reporting`;
  return `- ${name}: ${readings.join(", ")}${stale ? " (an old reading, the sensor has stopped reporting)" : ""}`;
}
