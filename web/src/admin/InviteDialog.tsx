import Alert from "@mui/material/Alert";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import type { CreatedLink, CreateInviteRequest, PeopleList } from "../../../src/http/protocol.ts";
import { ActionDialog } from "../../shared/ActionDialog";
import { AppChoices } from "./AppChoices";
import { LinkDialog } from "./LinkDialog";

type InviteDialogProps = {
  apps: PeopleList["apps"];
  onCreate: (invite: CreateInviteRequest) => Promise<CreatedLink>;
  onClose: () => void;
};

/**
 * Makes an invite, then shows its link.
 */
export function InviteDialog({ apps, onCreate, onClose }: InviteDialogProps) {
  const [note, setNote] = useState("");
  const [chosenApps, setChosenApps] = useState(apps.map((app) => app.id));
  const [created, setCreated] = useState<CreatedLink | null>(null);
  if (created) {
    return (
      <LinkDialog link={created} onClose={onClose}>
        <Alert severity="info">
          Their device needs this server's certificate first, or it shows a security warning. They get it from{" "}
          {new URL(created.url).origin}
          /ca.crt
        </Alert>
      </LinkDialog>
    );
  }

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
