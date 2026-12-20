import AccountCircleIcon from "@mui/icons-material/AccountCircle";
import AddIcon from "@mui/icons-material/Add";
import DevicesIcon from "@mui/icons-material/Devices";
import LogoutIcon from "@mui/icons-material/Logout";
import TerminalIcon from "@mui/icons-material/Terminal";
import AppBar from "@mui/material/AppBar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import Toolbar from "@mui/material/Toolbar";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import type { Status } from "../api/client";
import { shortRunId } from "../format";

export type View = "chat" | "logs";

export type AccountMenuProps = {
  user: string;
  admin: boolean;
  onLogout: () => void;
  onLogoutEverywhere: () => void;
};

type Props = {
  view: View;
  onViewChange: (view: View) => void;
  status: Status | null;
  onNewChat: () => void;
  newChatDisabled: boolean;
  account: AccountMenuProps | null; // null when login is off: no account menu
};

export function AppHeader({ view, onViewChange, status, onNewChat, newChatDisabled, account }: Props) {
  return (
    <AppBar position="static" sx={{ borderBottom: 1, borderColor: "divider" }}>
      <Toolbar variant="dense" sx={{ gap: { xs: 1, sm: 2 }, minHeight: 48, px: { xs: 1.5, sm: 2 } }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, color: "primary.main", flex: "none" }}>
          <TerminalIcon fontSize="small" />
          <Typography sx={{ fontWeight: 600, whiteSpace: "nowrap", display: { xs: "none", sm: "block" } }}>
            home-ai
          </Typography>
        </Box>

        <Tabs value={view} onChange={(_, v: View) => onViewChange(v)} textColor="inherit" indicatorColor="primary">
          <Tab value="chat" label="Chat" />
          <Tab value="logs" label="Logs" />
        </Tabs>

        <Box sx={{ flex: 1 }} />

        {status && (
          <Tooltip title={`Run ${status.runId}`}>
            <Typography
              variant="caption"
              color="text.secondary"
              noWrap
              sx={{ display: { xs: "none", md: "block" } }}
            >
              {status.model} · {status.tools.join(", ")} · run {shortRunId(status.runId)}
            </Typography>
          </Tooltip>
        )}

        <Tooltip title="Start a new run: fresh conversation and a new log file (/new)">
          <span>
            {/* Full button on wider screens, just the icon on phones. */}
            <Button
              size="small"
              variant="outlined"
              startIcon={<AddIcon />}
              onClick={onNewChat}
              disabled={newChatDisabled}
              sx={{ display: { xs: "none", sm: "inline-flex" }, whiteSpace: "nowrap" }}
            >
              New chat
            </Button>
            <IconButton
              size="small"
              aria-label="New chat"
              onClick={onNewChat}
              disabled={newChatDisabled}
              sx={{ display: { xs: "inline-flex", sm: "none" }, border: 1, borderColor: "divider" }}
            >
              <AddIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>

        {account && <AccountMenu {...account} />}
      </Toolbar>
    </AppBar>
  );
}

/** Who's signed in, with sign-out options. The name shows on wider screens; phones get the icon. */
function AccountMenu({ user, admin, onLogout, onLogoutEverywhere }: AccountMenuProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = () => setAnchor(null);
  return (
    <>
      <Button
        size="small"
        color="inherit"
        onClick={(e) => setAnchor(e.currentTarget)}
        aria-label={`Account: ${user}`}
        startIcon={<AccountCircleIcon />}
        sx={{ textTransform: "none", minWidth: 0, flex: "none", "& .MuiButton-startIcon": { mr: { xs: 0, sm: 1 } } }}
      >
        <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
          {user}
        </Box>
      </Button>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={close} anchorOrigin={{ vertical: "bottom", horizontal: "right" }} transformOrigin={{ vertical: "top", horizontal: "right" }}>
        <Box sx={{ px: 2, py: 1 }}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {user}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {admin ? "Admin · sees everyone's logs" : "Signed in"}
          </Typography>
        </Box>
        <Divider />
        <MenuItem onClick={() => { close(); onLogout(); }}>
          <ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>
          <ListItemText>Sign out</ListItemText>
        </MenuItem>
        <MenuItem onClick={() => { close(); onLogoutEverywhere(); }}>
          <ListItemIcon><DevicesIcon fontSize="small" /></ListItemIcon>
          <ListItemText primary="Sign out everywhere" secondary="Every device signed in as you" />
        </MenuItem>
      </Menu>
    </>
  );
}
