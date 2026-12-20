import AddIcon from "@mui/icons-material/Add";
import LogoutIcon from "@mui/icons-material/Logout";
import TerminalIcon from "@mui/icons-material/Terminal";
import AppBar from "@mui/material/AppBar";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import Toolbar from "@mui/material/Toolbar";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import type { Status } from "../api/client";
import { shortRunId } from "../format";

export type View = "chat" | "logs";

type Props = {
  view: View;
  onViewChange: (view: View) => void;
  status: Status | null;
  onNewChat: () => void;
  newChatDisabled: boolean;
  onLogout?: () => void; // shown only when login is on
};

export function AppHeader({ view, onViewChange, status, onNewChat, newChatDisabled, onLogout }: Props) {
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

        {onLogout && (
          <Tooltip title="Sign out">
            <IconButton size="small" aria-label="Sign out" onClick={onLogout}>
              <LogoutIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
      </Toolbar>
    </AppBar>
  );
}
