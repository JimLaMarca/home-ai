import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useState, type ReactNode } from "react";
import type { CreatedLink } from "../../../src/http/protocol.ts";
import { formatDay } from "./format-day";

type LinkDialogProps = {
  link: CreatedLink;
  onClose: () => void;
  children?: ReactNode;
};

/**
 * Shows a new link to send someone. This is the only time it can be copied.
 */
export function LinkDialog({ link, onClose, children }: LinkDialogProps) {
  const [copyNote, setCopyNote] = useState<string | null>(null);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopyNote("Copied.");
    } catch {
      setCopyNote("Couldn't copy it. Select the link and copy it yourself.");
    }
  };

  return (
    <Dialog open fullWidth maxWidth="sm">
      <DialogTitle>Send them this link</DialogTitle>
      <DialogContent sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <TextField
          value={link.url}
          fullWidth
          size="small"
          onFocus={(event) => event.target.select()}
          slotProps={{ htmlInput: { readOnly: true, "aria-label": "Link" } }}
        />
        <Typography variant="body2" color="text.secondary">
          It works once, until {formatDay(link.expiresAt)}, and only on your home network. Anyone with the link can use
          it, so send it privately. You won't see it again after you close this.
        </Typography>
        {children}
        {copyNote && <Typography role="status">{copyNote}</Typography>}
      </DialogContent>
      <DialogActions>
        <Button color="inherit" onClick={onClose}>
          Done
        </Button>
        <Button variant="contained" onClick={() => void copyLink()}>
          Copy link
        </Button>
      </DialogActions>
    </Dialog>
  );
}
