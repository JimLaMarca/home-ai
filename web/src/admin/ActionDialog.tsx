import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import { useState, type FormEvent, type ReactNode } from "react";

type ActionDialogProps = {
  title: string;
  confirmLabel: string;
  isDangerous?: boolean;
  /**
   * does the work; the dialog stays open and shows the message if it throws
   */
  onConfirm: () => Promise<void>;
  onClose: () => void;
  children: ReactNode;
};

/**
 * A dialog with Cancel and one button that does something on the server.
 */
export function ActionDialog({ title, confirmLabel, isDangerous = false, onConfirm, onClose, children }: ActionDialogProps) {
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const confirm = async (event: FormEvent) => {
    event.preventDefault();
    setWorking(true);
    setError(null);
    try {
      await onConfirm();
    } catch (actionError) {
      setError((actionError as Error).message);
    } finally {
      setWorking(false);
    }
  };

  return (
    <Dialog open onClose={working ? undefined : onClose} fullWidth maxWidth="xs">
      <form onSubmit={confirm}>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {children}
        </DialogContent>
        <DialogActions>
          <Button color="inherit" onClick={onClose} disabled={working}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" color={isDangerous ? "error" : "primary"} disabled={working}>
            {confirmLabel}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
