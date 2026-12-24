/**
 * What you can turn on or off for a Haiku chat. Haiku runs at Anthropic, so whatever is on may leave this computer.
 * The page shows them in this order.
 */
export const HAIKU_SWITCHES = [
  { id: "web", label: "Web pages" },
  { id: "food", label: "Recipes, meal plan and groceries" },
  { id: "weather", label: "Weather" },
  { id: "todos", label: "To-dos" },
  { id: "calendars", label: "Calendars" },
  { id: "files", label: "Files" },
  { id: "sheets", label: "Sheets" },
  { id: "rules", label: "Your own AI rules" },
] as const;

export type HaikuSwitch = (typeof HAIKU_SWITCHES)[number]["id"];

export const HAIKU_SWITCH_IDS = HAIKU_SWITCHES.map(({ id }) => id);

/**
 * Whether Haiku may use a tool: when this switch is on, always, or never. "rules" isn't here, since that's not a tool.
 */
export type HaikuAccess = Exclude<HaikuSwitch, "rules"> | "always" | "never";

/**
 * The names of the switches that are on, like "Weather, Files".
 */
export function describeHaikuSwitches(switchesOn: readonly HaikuSwitch[]): string {
  const labels = HAIKU_SWITCHES.filter(({ id }) => switchesOn.includes(id)).map(({ label }) => label);
  return labels.join(", ") || "only what you type";
}
