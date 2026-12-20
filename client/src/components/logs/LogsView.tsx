import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import { useLogs } from "../../hooks/useLogs";
import { RunEvents } from "./RunEvents";
import { RunList } from "./RunList";

type LogsViewProps = {
  tabIsShowing: boolean;
  /**
   * label each run with whose it is (for admins, who see everyone's)
   */
  showRunOwners: boolean;
};

/**
 * Past and current run logs: the list of runs on the left (on top on phones), the selected run's
 * events on the right.
 */
export function LogsView({ tabIsShowing, showRunOwners }: LogsViewProps) {
  const logs = useLogs(tabIsShowing);
  const selectedRunIsLive = logs.selectedRunId !== null && logs.selectedRunId === logs.currentRunId;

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
        {logs.error && (
          <Alert severity="error" sx={{ margin: 1 }}>
            {logs.error}
          </Alert>
        )}
        <RunList
          runs={logs.runs}
          currentRunId={logs.currentRunId}
          selectedRunId={logs.selectedRunId}
          onSelectRun={logs.selectRun}
          showRunOwners={showRunOwners}
        />
      </Box>
      <RunEvents runId={logs.selectedRunId} live={selectedRunIsLive} events={logs.events} />
    </Box>
  );
}
