import Box from "@mui/material/Box";
import { useRef } from "react";
import type { Chat } from "../../hooks/useChat";
import { PromptBar } from "./PromptBar";
import { Transcript } from "./Transcript";

const HELP = `commands:
  /new     start a new run (fresh conversation, new log file)
  /clear   clear the screen (the conversation is kept)
  /logs    open the logs tab
  /help    this list
keys: ↑/↓ history · ctrl+L clear screen`;

type Props = {
  chat: Chat;
  onNewChat: () => void;
  onShowLogs: () => void;
};

/** The terminal-style chat: transcript on top, prompt at the bottom, slash commands. */
export function ChatView({ chat, onNewChat, onShowLogs }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);

  const runCommand = (text: string) => {
    const command = text.split(/\s+/)[0];
    switch (command) {
      case "/new":
      case "/reset":
        return onNewChat();
      case "/clear":
        return chat.clear();
      case "/logs":
        return onShowLogs();
      case "/help":
        return chat.info(HELP);
      default:
        return chat.error(`unknown command ${command} (try /help)`);
    }
  };

  return (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <Transcript entries={chat.entries} busy={chat.busy} onBackgroundClick={() => inputRef.current?.focus()} />
      <PromptBar
        inputRef={inputRef}
        disabled={chat.busy}
        onClearScreen={chat.clear}
        onSubmit={(text) => (text.startsWith("/") ? runCommand(text) : void chat.send(text))}
      />
    </Box>
  );
}
