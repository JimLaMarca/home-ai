import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api/client";
import { ChangesView } from "./components/changes/ChangesView";
import { ChatView } from "./components/chat/ChatView";
import type { Account } from "../../../../web/shared/AccountMenu";
import { AppHeader } from "./components/header/AppHeader";
import type { View } from "./components/header/ViewTabs";
import { JobsView } from "./components/jobs/JobsView";
import { LogsView } from "./components/logs/LogsView";
import { useChat } from "./hooks/useChat";
import { useStatus } from "./hooks/useStatus";

/**
 * The app once you're signed in: the header and its views. App holds the state both
 * views need (the server status and the chat) and passes it down.
 *
 * account is null when login is off (local only, no accounts), so there's no account menu.
 */
export function App({ account }: { account: Account | null }) {
  const [view, setView] = useState<View>("chat");
  const { status, setStatus, error, refreshStatus } = useStatus();
  const chat = useChat({ onSettled: refreshStatus });

  // Print a welcome line once the server's status first comes in.
  const hasGreeted = useRef(false);
  useEffect(() => {
    if (status && !hasGreeted.current) {
      hasGreeted.current = true;
      chat.addInfo(`home-ai · ${status.model} · tools: ${status.tools.join(", ")}\ntype a question, or /help`);
    }
  }, [status, chat]);

  const startNewChat = useCallback(async () => {
    try {
      const newStatus = await api.startNewRun();
      setStatus(newStatus);
      chat.addInfo(`— new run ${newStatus.runId} —`);
    } catch (error) {
      chat.addError((error as Error).message);
    }
  }, [chat, setStatus]);

  // With login off, whoever is at this computer counts as an admin.
  const isAdmin = !account || account.admin;

  return (
    <Box sx={{ height: "100dvh", display: "flex", flexDirection: "column" }}>
      <AppHeader
        view={view}
        onViewChange={setView}
        showJobs={isAdmin}
        status={status}
        onNewChat={startNewChat}
        newChatDisabled={chat.busy || (status?.busy ?? false)}
        account={account}
      />
      {error && <Alert severity="error">Can't reach the server: {error}</Alert>}

      {/* Both views stay mounted, so the chat keeps its place while you look at the logs. */}
      <Box sx={{ flex: 1, minHeight: 0, display: view === "chat" ? "block" : "none" }}>
        <ChatView
          chat={chat}
          serverBusy={status?.busy ?? false}
          onStopped={() => void refreshStatus()}
          onNewChat={startNewChat}
          onShowLogs={() => setView("logs")}
        />
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, display: view === "changes" ? "block" : "none" }}>
        <ChangesView tabIsShowing={view === "changes"} showOwners={isAdmin} />
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, display: view === "logs" ? "block" : "none" }}>
        <LogsView tabIsShowing={view === "logs"} showRunOwners={isAdmin} />
      </Box>
      {isAdmin && (
        <Box sx={{ flex: 1, minHeight: 0, display: view === "jobs" ? "block" : "none" }}>
          <JobsView tabIsShowing={view === "jobs"} />
        </Box>
      )}
    </Box>
  );
}
