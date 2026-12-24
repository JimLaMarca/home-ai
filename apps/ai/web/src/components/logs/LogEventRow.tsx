import Box from "@mui/material/Box";
import type { LogEvent } from "../../../../api/protocol.ts";
import { formatTimeWithMs } from "../../format";

/**
 * Color for each kind of event. Anything not listed is grey, and errors are always red.
 */
const EVENT_COLORS: Record<string, string> = {
  model_call: "secondary.main",
  tool_call: "warning.main",
  final_answer: "success.main",
  user_message: "#d2a8ff",
};

/**
 * Fields every event has, which the row already shows (or doesn't need to).
 */
const HIDDEN_FIELDS = new Set(["ts", "runId", "event"]);

function isErrorEvent(event: LogEvent): boolean {
  return (
    event.event === "model_error" || event.event === "fatal" || (event.event === "tool_call" && event.ok === false)
  );
}

/**
 * Turns an event's fields into "key=value  key=value".
 */
function formatEventFields(event: LogEvent): string {
  return Object.entries(event)
    .filter(([key]) => !HIDDEN_FIELDS.has(key))
    .map(([key, value]) => `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join("  ");
}

/**
 * One log line: the time, the event name colored by kind, then its fields.
 */
export function LogEventRow({ event }: { event: LogEvent }) {
  const isError = isErrorEvent(event);
  const nameColor = isError ? "error.main" : (EVENT_COLORS[event.event ?? ""] ?? "text.secondary");

  return (
    <Box sx={{ whiteSpace: "pre" }}>
      <Box component="span" sx={{ color: "text.secondary" }}>
        {formatTimeWithMs(event.ts)}
      </Box>
      {"  "}
      <Box component="span" sx={{ color: nameColor, display: "inline-block", minWidth: "15ch" }}>
        {event.event ?? "?"}
      </Box>{" "}
      <Box component="span" sx={{ color: isError ? "error.main" : "text.secondary" }}>
        {formatEventFields(event)}
      </Box>
    </Box>
  );
}
