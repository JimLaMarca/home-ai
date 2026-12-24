import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import Typography from "@mui/material/Typography";
import { useEffect, useRef } from "react";
import type { LogEvent } from "../../api/client";
import { monoFont } from "../../../../../../web/shared/theme";
import { DeleteRunButton } from "./DeleteRunButton";
import { LogEventRow } from "./LogEventRow";

type RunEventsProps = {
  runId: string | null;
  live: boolean;
  events: LogEvent[];
  /**
   * set when you may delete this run; shows the delete button
   */
  onDelete?: (runId: string) => Promise<void>;
};

/**
 * The selected run's events, one per line. Follows new events at the bottom while the run is live.
 */
export function RunEvents({ runId, live, events, onDelete }: RunEventsProps) {
  const scrollBoxRef = useRef<HTMLDivElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: it has to scroll whenever a new event comes in
  useEffect(() => {
    const scrollBox = scrollBoxRef.current;
    if (live && scrollBox) scrollBox.scrollTop = scrollBox.scrollHeight;
  }, [events, live]);

  return (
    <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
      <Box
        sx={{
          paddingX: 2,
          paddingY: 1.25,
          borderBottom: 1,
          borderColor: "divider",
          display: "flex",
          alignItems: "center",
          gap: 1,
        }}
      >
        <Typography variant="body2" color="text.secondary" noWrap sx={{ fontFamily: monoFont }}>
          {runId ?? "Select a run"}
        </Typography>
        {live && <Chip label="live" color="success" size="small" />}
        {runId && onDelete && <DeleteRunButton runId={runId} onDelete={onDelete} look="labeled" />}
      </Box>
      <Box
        ref={scrollBoxRef}
        sx={{
          flex: 1,
          overflow: "auto",
          paddingX: 2,
          paddingY: 1.25,
          fontFamily: monoFont,
          fontSize: 12.5,
          lineHeight: 1.6,
        }}
      >
        {/* Log lines never change or reorder, so their position works as a key. */}
        {events.map((event, position) => (
          <LogEventRow key={position} event={event} />
        ))}
      </Box>
    </Box>
  );
}
