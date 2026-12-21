import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import type { Status } from "../../api/client";
import { getShortRunId } from "../../format";

/**
 * The model, its tools, and the current run. Only shown on wider screens.
 */
export function RunInfo({ status }: { status: Status }) {
  return (
    <Tooltip title={`Run ${status.runId}`}>
      <Typography variant="caption" color="text.secondary" noWrap sx={{ display: { xs: "none", md: "block" } }}>
        {status.model} · {status.tools.join(", ")} · run {getShortRunId(status.runId)}
      </Typography>
    </Tooltip>
  );
}
