import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import { ActionDialog } from "#shared/ActionDialog.tsx";

type DeleteRunButtonProps = {
  runId: string;
  onDelete: (runId: string) => Promise<unknown>;
  /**
   * "icon" is a small red trash can (for the run list); "labeled" is a "Delete log" button
   * (for the run's header)
   */
  look: "icon" | "labeled";
};

/**
 * A delete button that asks "Delete this run?" first, since a deleted log can't be brought back.
 */
export function DeleteRunButton({ runId, onDelete, look }: DeleteRunButtonProps) {
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      {look === "icon" ? (
        <Tooltip title="Delete log">
          <IconButton size="small" color="error" aria-label={`Delete log ${runId}`} onClick={() => setConfirming(true)}>
            <DeleteOutlineIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      ) : (
        <Button
          size="small"
          color="error"
          variant="outlined"
          startIcon={<DeleteOutlineIcon />}
          onClick={() => setConfirming(true)}
          sx={{ marginLeft: "auto", flex: "none" }}
        >
          Delete log
        </Button>
      )}
      {confirming && (
        <ActionDialog
          title="Delete this run?"
          confirmLabel="Delete"
          isDangerous
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            await onDelete(runId);
            setConfirming(false);
          }}
        >
          <Typography>The log for run {runId} will be deleted for good. This can't be undone.</Typography>
        </ActionDialog>
      )}
    </>
  );
}
