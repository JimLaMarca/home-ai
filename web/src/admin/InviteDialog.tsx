import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import type { CreatedInvite, CreateInviteRequest, PeopleList } from "../../../src/http/protocol.ts";
import { ActionDialog } from "./ActionDialog";
import { AppChoices } from "./AppChoices";
import { formatDay } from "./format-day";

/**
 * Shows a new invite's link. This is the only time it can be copied.
 */
function InviteLinkDialog({ invite, onClose }: { invite: CreatedInvite; onClose: () => void }) {
  const [copyNote, setCopyNote] = useState<string | null>(null);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(invite.url);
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
          value={invite.url}
          fullWidth
          size="small"
          onFocus={(event) => event.target.select()}
          slotProps={{ htmlInput: { readOnly: true, "aria-label": "Invite link" } }}
        />
        <Typography variant="body2" color="text.secondary">
          It works once, until {formatDay(invite.expiresAt)}, and only on your home network. Anyone with the link can use it, so send it
          privately. You won't see it again after you close this.
        </Typography>
        <Alert severity="info">
          Their device needs this server's certificate first, or it shows a security warning. They get it from {new URL(invite.url).origin}
          /ca.crt
        </Alert>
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

type InviteDialogProps = {
  apps: PeopleList["apps"];
  onCreate: (invite: CreateInviteRequest) => Promise<CreatedInvite>;
  onClose: () => void;
};

/**
 * Makes an invite, then shows its link.
 */
export function InviteDialog({ apps, onCreate, onClose }: InviteDialogProps) {
  const [note, setNote] = useState("");
  const [chosenApps, setChosenApps] = useState(apps.map((app) => app.id));
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  if (created) return <InviteLinkDialog invite={created} onClose={onClose} />;

  return (
    <ActionDialog
      title="Invite someone"
      confirmLabel="Make link"
      onConfirm={async () => setCreated(await onCreate({ note, apps: chosenApps }))}
      onClose={onClose}
    >
      <Typography variant="body2" color="text.secondary">
        You get a link to send them. They pick their own username and password.
      </Typography>
      <TextField
        label="Who is it for?"
        helperText="Only admins see this."
        autoFocus
        value={note}
        onChange={(event) => setNote(event.target.value)}
        slotProps={{ htmlInput: { maxLength: 60 } }}
      />
      <AppChoices apps={apps} chosen={chosenApps} onChange={setChosenApps} />
    </ActionDialog>
  );
}
