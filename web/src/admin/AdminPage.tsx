import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import PersonAddIcon from "@mui/icons-material/PersonAdd";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import IconButton from "@mui/material/IconButton";
import List from "@mui/material/List";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import type { Invite, Person } from "../../../src/http/protocol.ts";
import { AccountMenu, type Account } from "#shared/AccountMenu.tsx";
import { ActionDialog } from "#shared/ActionDialog.tsx";
import { EditPersonDialog } from "./EditPersonDialog";
import { InviteDialog } from "./InviteDialog";
import { InviteList } from "./InviteList";
import { PersonRow, type PersonAction } from "./PersonRow";
import { ResetPasswordDialog } from "./ResetPasswordDialog";
import { usePeople } from "./usePeople";

type OpenDialog =
  { kind: "invite" } | { kind: "cancel-invite"; invite: Invite } | { kind: PersonAction; person: Person };

/**
 * Where admins invite people, choose what they can open, and remove them. The server refuses
 * everyone else.
 */
export function AdminPage({ account }: { account: Account }) {
  const { list, error, actions } = usePeople();
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const closeDialog = () => setDialog(null);
  const runThenClose = (action: () => Promise<unknown>) => async () => {
    await action();
    closeDialog();
  };

  return (
    <Box sx={{ maxWidth: 800, marginX: "auto", padding: { xs: 2, sm: 4 } }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, marginBottom: 3 }}>
        <IconButton href="/" aria-label="Back to home" edge="start">
          <ArrowBackIcon />
        </IconButton>
        <Typography component="h1" variant="h5" sx={{ fontWeight: 600, flexGrow: 1 }}>
          People
        </Typography>
        {list && (
          <Button variant="contained" startIcon={<PersonAddIcon />} onClick={() => setDialog({ kind: "invite" })}>
            Invite
          </Button>
        )}
        <AccountMenu account={account} />
      </Box>

      {error && <Alert severity="error">{error.message}</Alert>}
      {!list && !error && <CircularProgress />}
      <List disablePadding>
        {list?.people.map((person) => (
          <PersonRow
            key={person.username}
            person={person}
            isYou={person.username === account.user}
            apps={list.apps}
            onAction={(kind) => setDialog({ kind, person })}
          />
        ))}
      </List>
      {list && list.invites.length > 0 && (
        <Box component="section" sx={{ marginTop: 4 }}>
          <Typography component="h2" variant="subtitle2" color="text.secondary">
            Waiting for a reply
          </Typography>
          <InviteList
            invites={list.invites}
            apps={list.apps}
            onCancel={(invite) => setDialog({ kind: "cancel-invite", invite })}
          />
        </Box>
      )}

      {list && dialog?.kind === "invite" && (
        <InviteDialog apps={list.apps} onCreate={actions.createInvite} onClose={closeDialog} />
      )}
      {list && dialog?.kind === "edit" && (
        <EditPersonDialog
          person={dialog.person}
          isYou={dialog.person.username === account.user}
          apps={list.apps}
          onSave={(change) => actions.changePerson(dialog.person.username, change)}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "reset-password" && (
        <ResetPasswordDialog
          username={dialog.person.username}
          onCreate={() => actions.createPasswordReset(dialog.person.username)}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "sign-out" && (
        <ActionDialog
          title={`Sign out ${dialog.person.username}?`}
          confirmLabel="Sign out"
          onConfirm={runThenClose(() => actions.signOutPerson(dialog.person.username))}
          onClose={closeDialog}
        >
          <Typography>They'll have to sign in again on every device.</Typography>
        </ActionDialog>
      )}
      {dialog?.kind === "remove" && (
        <ActionDialog
          title={`Remove ${dialog.person.username}?`}
          confirmLabel="Remove"
          isDangerous
          onConfirm={runThenClose(() => actions.removePerson(dialog.person.username))}
          onClose={closeDialog}
        >
          <Typography>
            They're signed out right away and can't sign in again. You can't undo this. Their recipes stay in Kitchen,
            and their AI logs stay until they're 30 days old.
          </Typography>
        </ActionDialog>
      )}
      {dialog?.kind === "cancel-invite" && (
        <ActionDialog
          title="Cancel this invite?"
          confirmLabel="Stop the link"
          isDangerous
          onConfirm={runThenClose(() => actions.cancelInvite(dialog.invite.id))}
          onClose={closeDialog}
        >
          <Typography>The link stops working.</Typography>
        </ActionDialog>
      )}
    </Box>
  );
}
