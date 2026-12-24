import Typography from "@mui/material/Typography";
import { useState } from "react";
import type { CreatedLink } from "../../../src/http/protocol.ts";
import { ActionDialog } from "#shared/ActionDialog.tsx";
import { LinkDialog } from "./LinkDialog";

type ResetPasswordDialogProps = {
  username: string;
  onCreate: () => Promise<CreatedLink>;
  onClose: () => void;
};

/**
 * Makes a link for setting up a new sign-in, then shows it.
 */
export function ResetPasswordDialog({ username, onCreate, onClose }: ResetPasswordDialogProps) {
  const [created, setCreated] = useState<CreatedLink | null>(null);
  if (created) return <LinkDialog link={created} onClose={onClose} />;

  return (
    <ActionDialog
      title={`Reset ${username}'s sign-in?`}
      confirmLabel="Make link"
      onConfirm={async () => setCreated(await onCreate())}
      onClose={onClose}
    >
      <Typography>
        You get a link to send them, for setting up Face ID or a new password. When they use it, they're signed out on
        every other device, and their old password and Face ID stop working. Nothing changes until then.
      </Typography>
    </ActionDialog>
  );
}
