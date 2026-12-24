import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { readSignedInReply } from "#shared/request.ts";
import { aiApi } from "./api/client";
import { ChangesView } from "./components/changes/ChangesView";
import { ChatView } from "./components/chat/ChatView";
import type { Account } from "#shared/AccountMenu.tsx";
import { AppHeader } from "./components/header/AppHeader";
import { HaikuDialog } from "./components/haiku/HaikuDialog";
import type { HaikuSwitch } from "../../shared/haiku-switches.ts";
import type { View } from "./components/header/ViewTabs";
import { JobsView } from "./components/jobs/JobsView";
import { LogsView } from "./components/logs/LogsView";
import { useChat } from "./hooks/useChat";
import { statusQuery, useStatus } from "./hooks/useStatus";

/**
 * The app once you're signed in: the header and its views. App holds what they
 * share (the server status and the chat) and passes it down.
 *
 * account is null when login is off (local only, no accounts), so there's no account menu.
 */
export function App({ account }: { account: Account | null }) {
  const [view, setView] = useState<View>("chat");
  const [choosingHaiku, setChoosingHaiku] = useState(false);
  const queryClient = useQueryClient();
  const { data: status, error } = useStatus();
  const refreshStatus = useCallback(() => void queryClient.invalidateQueries(statusQuery), [queryClient]);
  const chat = useChat({ onSettled: refreshStatus });
  const { addInfo, addError } = chat;

  // Print a welcome line once the server's status first comes in.
  const hasGreeted = useRef(false);
  useEffect(() => {
    if (status && !hasGreeted.current) {
      hasGreeted.current = true;
      addInfo(`home-ai · ${status.model} · tools: ${status.tools.join(", ")}\ntype a question, or /help`);
    }
  }, [status, addInfo]);

  const startNewChat = useCallback(async () => {
    try {
      queryClient.setQueryData(statusQuery.queryKey, await readSignedInReply(aiApi.new.$post()));
      addInfo("— new chat —");
    } catch (error) {
      addError((error as Error).message);
    }
  }, [addInfo, addError, queryClient]);

  const startHaikuChat = useCallback(
    async (canSee: HaikuSwitch[]) => {
      queryClient.setQueryData(statusQuery.queryKey, await readSignedInReply(aiApi.haiku.$post({ json: { canSee } })));
      addInfo("— new chat with Haiku — it can't see anything above this line");
      setView("chat");
    },
    [addInfo, queryClient],
  );

  // With login off, whoever is at this computer counts as an admin.
  const isAdmin = !account || account.admin;

  return (
    <Box sx={{ height: "100dvh", display: "flex", flexDirection: "column" }}>
      <AppHeader
        view={view}
        onViewChange={setView}
        showJobs={isAdmin}
        status={status ?? null}
        onNewChat={startNewChat}
        onUseHaiku={() => setChoosingHaiku(true)}
        newChatDisabled={chat.busy || (status?.busy ?? false)}
        account={account}
      />
      {choosingHaiku && <HaikuDialog onStart={startHaikuChat} onClose={() => setChoosingHaiku(false)} />}
      {error && <Alert severity="error">Can't reach the server: {error.message}</Alert>}

      {/* The views stay mounted, so the chat keeps its place while you look at the logs. */}
      <Box sx={{ flex: 1, minHeight: 0, display: view === "chat" ? "block" : "none" }}>
        <ChatView
          chat={chat}
          serverBusy={status?.busy ?? false}
          haikuCanSee={status?.haikuCanSee ?? null}
          onStopped={refreshStatus}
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
