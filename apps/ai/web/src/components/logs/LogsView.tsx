import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import { useState } from "react";
import { useLogs } from "../../hooks/useLogs";
import { RunEvents } from "./RunEvents";
import { getRunOwnerLabel, RunList } from "./RunList";
import { RunSearch } from "./RunSearch";

type LogsViewProps = {
  tabIsShowing: boolean;
  /**
   * label each run with whose it is, and show the user search (for admins, who see everyone's)
   */
  showRunOwners: boolean;
};

/**
 * Past and current run logs: the list of runs on the left (on top on phones), the selected run's
 * events on the right.
 */
export function LogsView({ tabIsShowing, showRunOwners }: LogsViewProps) {
  const logs = useLogs(tabIsShowing);
  const [userSearch, setUserSearch] = useState("");
  const selectedRunIsLive = logs.selectedRunId !== null && logs.selectedRunId === logs.currentRunId;
  const selectedRun = logs.runs.find((run) => run.runId === logs.selectedRunId);

  const searchText = userSearch.trim().toLowerCase();
  const shownRuns =
    showRunOwners && searchText
      ? logs.runs.filter((run) => getRunOwnerLabel(run).toLowerCase().includes(searchText))
      : logs.runs;

  return (
    <Box sx={{ display: "flex", flexDirection: { xs: "column", sm: "row" }, height: "100%" }}>
      <Box
        sx={{
          width: { xs: "auto", sm: 320 },
          maxHeight: { xs: "35%", sm: "none" },
          flex: "none",
          overflowY: "auto",
          borderRight: { sm: 1 },
          borderBottom: { xs: 1, sm: 0 },
          borderColor: "divider",
        }}
      >
        {showRunOwners && (
          <Box
            sx={{
              padding: 1,
              borderBottom: 1,
              borderColor: "divider",
              position: "sticky",
              top: 0,
              zIndex: 1,
              backgroundColor: "background.default",
            }}
          >
            <RunSearch value={userSearch} onChange={setUserSearch} />
          </Box>
        )}
        {logs.error && (
          <Alert severity="error" sx={{ margin: 1 }}>
            {logs.error.message}
          </Alert>
        )}
        <RunList
          runs={shownRuns}
          currentRunId={logs.currentRunId}
          selectedRunId={logs.selectedRunId}
          onSelectRun={logs.selectRun}
          showRunOwners={showRunOwners}
          emptyMessage={searchText ? "No runs match that user." : undefined}
          onDeleteRun={logs.deleteRun}
        />
      </Box>
      <RunEvents
        runId={logs.selectedRunId}
        live={selectedRunIsLive}
        events={logs.events}
        onDelete={selectedRun?.canDelete ? logs.deleteRun : undefined}
      />
    </Box>
  );
}
