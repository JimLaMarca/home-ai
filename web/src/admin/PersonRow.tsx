import MoreVertIcon from "@mui/icons-material/MoreVert";
import Chip from "@mui/material/Chip";
import IconButton from "@mui/material/IconButton";
import ListItem from "@mui/material/ListItem";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import { useState } from "react";
import type { PeopleList, Person } from "../../../src/http/protocol.ts";
import { formatDay } from "./format-day";

export type PersonAction = "edit" | "reset-password" | "sign-out" | "remove";

/**
 * Says which apps someone can open, by name.
 */
export function describeApps(appIds: string[] | null, apps: PeopleList["apps"]): string {
  if (!appIds) return "Every app";
  const names = apps.filter((app) => appIds.includes(app.id)).map((app) => app.name);
  return names.join(", ") || "No apps";
}

type PersonRowProps = {
  person: Person;
  isYou: boolean;
  apps: PeopleList["apps"];
  onAction: (action: PersonAction) => void;
};

/**
 * One account, with a menu of what you can do to it.
 */
export function PersonRow({ person, isYou, apps, onAction }: PersonRowProps) {
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const chooseAction = (action: PersonAction) => {
    setMenuAnchor(null);
    onAction(action);
  };

  return (
    <ListItem
      divider
      secondaryAction={
        <IconButton
          edge="end"
          aria-label={`Options for ${person.username}`}
          onClick={(event) => setMenuAnchor(event.currentTarget)}
        >
          <MoreVertIcon />
        </IconButton>
      }
    >
      <ListItemText
        primary={
          <>
            {person.username}
            {isYou && " (you)"}
            {person.admin && (
              <Chip label="Admin" size="small" color="primary" variant="outlined" sx={{ marginLeft: 1 }} />
            )}
          </>
        }
        secondary={`${describeApps(person.apps, apps)} · since ${formatDay(person.createdAt)}`}
      />
      <Menu anchorEl={menuAnchor} open={menuAnchor !== null} onClose={() => setMenuAnchor(null)}>
        <MenuItem onClick={() => chooseAction("edit")}>Edit</MenuItem>
        <MenuItem onClick={() => chooseAction("reset-password")}>Reset password</MenuItem>
        <MenuItem onClick={() => chooseAction("sign-out")}>Sign out everywhere</MenuItem>
        {!isYou && (
          <MenuItem onClick={() => chooseAction("remove")} sx={{ color: "error.main" }}>
            Remove
          </MenuItem>
        )}
      </Menu>
    </ListItem>
  );
}
