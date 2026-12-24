import Button from "@mui/material/Button";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemText from "@mui/material/ListItemText";
import type { Invite, PeopleList } from "../../../src/http/protocol.ts";
import { formatDay } from "./format-day";
import { describeApps } from "./PersonRow";

type InviteListProps = {
  invites: Invite[];
  apps: PeopleList["apps"];
  onCancel: (invite: Invite) => void;
};

/**
 * Invites nobody has used yet.
 */
export function InviteList({ invites, apps, onCancel }: InviteListProps) {
  return (
    <List disablePadding>
      {invites.map((invite) => (
        <ListItem
          key={invite.id}
          divider
          secondaryAction={
            <Button size="small" color="error" onClick={() => onCancel(invite)}>
              Cancel
            </Button>
          }
        >
          <ListItemText
            primary={invite.note || "No name"}
            secondary={`${describeApps(invite.apps, apps)} · from ${invite.createdBy} · until ${formatDay(invite.expiresAt)}`}
            sx={{ paddingRight: 5 }}
          />
        </ListItem>
      ))}
    </List>
  );
}
