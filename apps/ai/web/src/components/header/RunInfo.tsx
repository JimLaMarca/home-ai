import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import type { Status } from "../../../../api/protocol.ts";
import { getShortRunId } from "../../format";

/**
 * The build and the current run, with the model in the tooltip. Only shown on wider screens.
 */
export function RunInfo({ status }: { status: Status }) {
  const buildNumber = __BUILD_NUMBER__.split(" ")[0];
  return (
    <Tooltip title={`${status.model} · build ${__BUILD_NUMBER__}${status.runId ? ` · run ${status.runId}` : ""}`}>
      <Typography variant="caption" color="text.secondary" noWrap sx={{ display: { xs: "none", md: "block" } }}>
        build {buildNumber}
        {status.runId && ` · run ${getShortRunId(status.runId)}`}
      </Typography>
    </Tooltip>
  );
}
