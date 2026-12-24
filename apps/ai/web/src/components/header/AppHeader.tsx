import AppBar from "@mui/material/AppBar";
import Box from "@mui/material/Box";
import Toolbar from "@mui/material/Toolbar";
import type { Status } from "../../../../api/protocol.ts";
import { AccountMenu, type Account } from "#shared/AccountMenu.tsx";
import { UseHaikuButton } from "../haiku/UseHaikuButton";
import { Brand } from "./Brand";
import { NewChatButton } from "./NewChatButton";
import { RunInfo } from "./RunInfo";
import { ViewTabs, type View } from "./ViewTabs";

type AppHeaderProps = {
  view: View;
  onViewChange: (view: View) => void;
  showJobs: boolean;
  status: Status | null;
  onNewChat: () => void;
  onUseHaiku: () => void;
  newChatDisabled: boolean;
  /**
   * null when login is off (local only, no accounts), so there's no account menu
   */
  account: Account | null;
};

/**
 * The bar across the top: brand and tabs on the left, then run info, the new chat button,
 * and the account menu on the right.
 */
export function AppHeader({
  view,
  onViewChange,
  showJobs,
  status,
  onNewChat,
  onUseHaiku,
  newChatDisabled,
  account,
}: AppHeaderProps) {
  return (
    <AppBar position="static" sx={{ borderBottom: 1, borderColor: "divider" }}>
      <Toolbar variant="dense" sx={{ gap: { xs: 0.5, sm: 2 }, minHeight: 48, paddingX: { xs: 1.5, sm: 2 } }}>
        <Brand />
        <ViewTabs view={view} onViewChange={onViewChange} showJobs={showJobs} />
        <Box sx={{ flex: 1 }} />
        {status && <RunInfo status={status} />}
        {status?.mayUseHaiku && <UseHaikuButton onClick={onUseHaiku} disabled={newChatDisabled} />}
        <NewChatButton onClick={onNewChat} disabled={newChatDisabled} />
        {account && <AccountMenu account={account} />}
      </Toolbar>
    </AppBar>
  );
}
