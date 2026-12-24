import { defineTool, type ToolDefinition } from "../harness/define-tool.ts";
import { FAMILY_HUB_TOOL, type FamilyHub, type Room } from "./shared/family-hub.ts";

/**
 * read_house_temperature: the temperature and humidity in each room, from the Govee sensors on Family Hub.
 */
export function createHouseTemperatureTool(familyHub: FamilyHub): ToolDefinition {
  return defineTool({
    ...FAMILY_HUB_TOOL,
    haiku: "never",
    name: "read_house_temperature",
    description:
      "Read the temperature and humidity inside the house, for each room with a Govee sensor. For the weather outside, use read_weather.",
    changesThings: false,
    jobLabel: "house temperatures",
    input: {},
    run: async () => (await familyHub.listRooms()).map(describeRoom).join("\n"),
  });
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
