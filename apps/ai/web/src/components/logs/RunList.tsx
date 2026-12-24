import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import Typography from "@mui/material/Typography";
import type { LogSummary } from "../../api/client";
import { formatDateTime, pluralize } from "../../format";
import { monoFont } from "../../../../../../web/shared/theme";
import { DeleteRunButton } from "./DeleteRunButton";

type RunListProps = {
  runs: LogSummary[];
  currentRunId: string | null;
  selectedRunId: string | null;
  onSelectRun: (runId: string) => void;
  showRunOwners: boolean;
  /**
   * what to say when there are no runs to show
   */
  emptyMessage?: string;
  /**
   * deletes a run; runs you may delete get a red trash can in their top right corner
   */
  onDeleteRun: (runId: string) => Promise<void>;
};

/**
 * Who a run belongs to, as shown on its label. Runs from the terminal chat have no user.
 */
export function getRunOwnerLabel(run: LogSummary): string {
  return run.user ?? "terminal / local";
}

/**
 * Every run you can see, newest first. The current run is marked, and runs with errors say how
 * many.
 */
export function RunList({
  runs,
  currentRunId,
  selectedRunId,
  onSelectRun,
  showRunOwners,
  emptyMessage = "No logs yet.",
  onDeleteRun,
}: RunListProps) {
  if (runs.length === 0) {
    return (
      <Typography color="text.secondary" sx={{ padding: 2 }}>
        {emptyMessage}
      </Typography>
    );
  }

  return (
    <List disablePadding>
      {runs.map((run) => (
        // The delete button sits beside the row's button rather than inside it (a button inside
        // a button isn't allowed), pinned to the top right corner.
        <ListItem
          key={run.runId}
          disablePadding
          divider
          secondaryAction={
            run.canDelete ? <DeleteRunButton runId={run.runId} onDelete={onDeleteRun} look="icon" /> : undefined
          }
          sx={{ "& .MuiListItemSecondaryAction-root": { top: 6, right: 6, transform: "none" } }}
        >
          <ListItemButton
            selected={run.runId === selectedRunId}
            onClick={() => onSelectRun(run.runId)}
            sx={{ display: "block", paddingY: 1.25, paddingRight: run.canDelete ? 6 : 2 }}
          >
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <Typography sx={{ fontWeight: 500 }}>{formatDateTime(run.startedAt)}</Typography>
              {run.runId === currentRunId && <Chip label="current" color="success" size="small" variant="outlined" />}
              {showRunOwners && <Chip label={getRunOwnerLabel(run)} size="small" variant="outlined" />}
            </Box>
            <Typography variant="body2" color="text.secondary">
              {pluralize(run.questions, "question")} · {pluralize(run.events, "event")}
              {run.errors > 0 && (
                <Box component="span" sx={{ color: "error.main" }}>
                  {" "}
                  · {pluralize(run.errors, "error")}
                </Box>
              )}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ fontFamily: monoFont, opacity: 0.7 }}>
              {run.runId}
            </Typography>
          </ListItemButton>
        </ListItem>
      ))}
    </List>
  );
}
