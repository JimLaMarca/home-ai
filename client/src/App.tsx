// The app shell: header with tabs, and the two views. App owns the state that crosses views
// (server status, the chat), and passes it down.

import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api/client";
import { AppHeader, type AccountMenuProps, type View } from "./components/AppHeader";
import { ChatView } from "./components/chat/ChatView";
import { LogsView } from "./components/logs/LogsView";
import { useChat } from "./hooks/useChat";
import { useStatus } from "./hooks/useStatus";

/** account is null when login is off (local-only, no accounts); then there's no account menu. */
export function App({ account }: { account: AccountMenuProps | null }) {
  const [view, setView] = useState<View>("chat");
  const { status, setStatus, error, refresh } = useStatus();
  const chat = useChat({ onSettled: refresh });

  // Print a welcome line once the server's status first arrives.
  const greeted = useRef(false);
  useEffect(() => {
    if (status && !greeted.current) {
      greeted.current = true;
      chat.info(`home-ai · ${status.model} · tools: ${status.tools.join(", ")}\ntype a question, or /help`);
    }
  }, [status, chat]);

  const newChat = useCallback(async () => {
    try {
      const next = await api.newRun();
      setStatus(next);
      chat.info(`— new run ${next.runId} —`);
    } catch (err) {
      chat.error((err as Error).message);
    }
  }, [chat, setStatus]);

  return (
    <Box sx={{ height: "100dvh", display: "flex", flexDirection: "column" }}>
      <AppHeader
        view={view}
        onViewChange={setView}
        status={status}
        onNewChat={newChat}
        newChatDisabled={chat.busy}
        account={account}
      />
      {error && <Alert severity="error">Can't reach the server: {error}</Alert>}
      {/* Both views stay mounted so the chat keeps its state while you look at logs. */}
      <Box sx={{ flex: 1, minHeight: 0, display: view === "chat" ? "block" : "none" }}>
        <ChatView chat={chat} onNewChat={newChat} onShowLogs={() => setView("logs")} />
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, display: view === "logs" ? "block" : "none" }}>
        {/* Admins (and open local mode) see everyone's runs, so show whose each one is. */}
        <LogsView active={view === "logs"} showOwners={!account || account.admin} />
      </Box>
    </Box>
  );
}
