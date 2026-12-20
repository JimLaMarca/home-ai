import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import List from "@mui/material/List";
import ListItemButton from "@mui/material/ListItemButton";
import Typography from "@mui/material/Typography";
import type { LogSummary } from "../../api/client";
import { formatDateTime, pluralize } from "../../format";
import { monoFont } from "../../theme";

type RunListProps = {
  runs: LogSummary[];
  currentRunId: string | null;
  selectedRunId: string | null;
  onSelectRun: (runId: string) => void;
  showRunOwners: boolean;
};

/**
 * Every run you can see, newest first. The current run is marked, and runs with errors say how
 * many.
 */
export function RunList({ runs, currentRunId, selectedRunId, onSelectRun, showRunOwners }: RunListProps) {
  if (runs.length === 0) {
    return (
      <Typography color="text.secondary" sx={{ padding: 2 }}>
        No logs yet.
      </Typography>
    );
  }

  return (
    <List disablePadding>
      {runs.map((run) => (
        <ListItemButton
          key={run.runId}
          selected={run.runId === selectedRunId}
          onClick={() => onSelectRun(run.runId)}
          divider
          sx={{ display: "block", paddingY: 1.25 }}
        >
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <Typography sx={{ fontWeight: 500 }}>{formatDateTime(run.startedAt)}</Typography>
            {run.runId === currentRunId && <Chip label="current" color="success" size="small" variant="outlined" />}
            {showRunOwners && <Chip label={run.user ?? "terminal / local"} size="small" variant="outlined" />}
          </Box>
          <Typography variant="body2" color="text.secondary">
            {pluralize(run.questions, "question")} · {pluralize(run.events, "event")}
            {run.errors > 0 && (
              <Box component="span" sx={{ color: "error.main" }}>
                {" "}· {pluralize(run.errors, "error")}
              </Box>
            )}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ fontFamily: monoFont, opacity: 0.7 }}>
            {run.runId}
          </Typography>
        </ListItemButton>
      ))}
    </List>
  );
}
