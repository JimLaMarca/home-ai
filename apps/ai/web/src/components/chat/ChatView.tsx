import Box from "@mui/material/Box";
import { useRef } from "react";
import type { Chat } from "../../hooks/useChat";
import { PromptBar } from "./PromptBar";
import { Transcript } from "./Transcript";

const HELP_TEXT = `commands:
  /new     start a new run (fresh conversation, new log file)
  /clear   clear the screen (the conversation is kept)
  /logs    open the logs tab
  /help    this list
keys: ↑/↓ history · ctrl+L clear screen`;

type ChatViewProps = {
  chat: Chat;
  onNewChat: () => void;
  onShowLogs: () => void;
};

/**
 * The terminal-style chat: the transcript on top, the prompt at the bottom, and slash commands.
 */
export function ChatView({ chat, onNewChat, onShowLogs }: ChatViewProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  /**
   * Handles "/new", "/help" and the rest. Anything after the command word is ignored.
   *
   * @param text everything that was typed, starting with the "/"
   */
  const runSlashCommand = (text: string) => {
    const command = text.split(/\s+/)[0];
    switch (command) {
      case "/new":
      case "/reset":
        return onNewChat();
      case "/clear":
        return chat.clearScreen();
      case "/logs":
        return onShowLogs();
      case "/help":
        return chat.addInfo(HELP_TEXT);
      default:
        return chat.addError(`unknown command ${command} (try /help)`);
    }
  };

  const handleSubmit = (text: string) => {
    if (text.startsWith("/")) {
      runSlashCommand(text);
    } else {
      void chat.sendMessage(text);
    }
  };

  return (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <Transcript
        entries={chat.entries}
        busy={chat.busy && !chat.waitingForApproval} // no thinking dots while it's waiting on you
        onAnswerApproval={(approvalId, decision, message) => void chat.answerApproval(approvalId, decision, message)}
        onBackgroundClick={() => inputRef.current?.focus()}
      />
      <PromptBar inputRef={inputRef} disabled={chat.busy} onClearScreen={chat.clearScreen} onSubmit={handleSubmit} />
    </Box>
  );
}
