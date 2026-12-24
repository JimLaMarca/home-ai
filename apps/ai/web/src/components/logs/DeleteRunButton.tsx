import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import { useState } from "react";

type DeleteRunButtonProps = {
  runId: string;
  onDelete: (runId: string) => Promise<void>;
  /**
   * "icon" is a small red trash can (for the run list); "labeled" is a "Delete log" button
   * (for the run's header)
   */
  look: "icon" | "labeled";
};

/**
 * A delete button that asks "Delete this run?" first, since a deleted log can't be brought back.
 * Shows the server's message in the dialog if the delete fails.
 */
export function DeleteRunButton({ runId, onDelete, look }: DeleteRunButtonProps) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const closeDialog = () => {
    setConfirming(false);
    setDeleteError(null);
  };

  const deleteRun = async () => {
    setDeleting(true);
    try {
      await onDelete(runId);
      closeDialog();
    } catch (requestError) {
      setDeleteError((requestError as Error).message);
    } finally {
      setDeleting(false);
    }
  };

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
      <Dialog open={confirming} onClose={closeDialog}>
        <DialogTitle>Delete this run?</DialogTitle>
        <DialogContent>
          <DialogContentText>The log for run {runId} will be deleted for good. This can't be undone.</DialogContentText>
          {deleteError && (
            <DialogContentText sx={{ color: "error.main", marginTop: 1 }}>{deleteError}</DialogContentText>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={closeDialog}>Cancel</Button>
          <Button color="error" variant="contained" onClick={deleteRun} disabled={deleting}>
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
