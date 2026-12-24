import Typography from "@mui/material/Typography";
import { useState } from "react";
import type { CreatedLink } from "../../../src/http/protocol.ts";
import { ActionDialog } from "../../shared/ActionDialog";
import { LinkDialog } from "./LinkDialog";

type ResetPasswordDialogProps = {
  username: string;
  onCreate: () => Promise<CreatedLink>;
  onClose: () => void;
};

/**
 * Makes a link for picking a new password, then shows it.
 */
export function ResetPasswordDialog({ username, onCreate, onClose }: ResetPasswordDialogProps) {
  const [created, setCreated] = useState<CreatedLink | null>(null);
  if (created) return <LinkDialog link={created} onClose={onClose} />;

  return (
    <ActionDialog
      title={`Reset ${username}'s password?`}
      confirmLabel="Make link"
      onConfirm={async () => setCreated(await onCreate())}
      onClose={onClose}
    >
      <Typography>
        You get a link to send them, for picking a new password. When they use it, they're signed out on every other
        device. Their old password works until then.
      </Typography>
    </ActionDialog>
  );
}
