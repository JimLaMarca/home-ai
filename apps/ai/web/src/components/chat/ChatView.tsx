import Box from "@mui/material/Box";
import { useRef } from "react";
import type { Chat } from "../../hooks/useChat";
import type { HaikuSwitch } from "../../../../shared/haiku-switches.ts";
import { HaikuLabel } from "../haiku/HaikuLabel";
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
  /**
   * the server is working on a message this page didn't send, like after a refresh
   */
  serverBusy: boolean;
  /**
   * what Haiku can see in this chat, or null when the home model answers
   */
  haikuCanSee: HaikuSwitch[] | null;
  onStopped: () => void;
  onNewChat: () => void;
  onShowLogs: () => void;
};

/**
 * The terminal-style chat: the transcript on top, the prompt at the bottom, and slash commands.
 */
export function ChatView({ chat, serverBusy, haikuCanSee, onStopped, onNewChat, onShowLogs }: ChatViewProps) {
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

  const handleSubmit = (text: string, thinkHarder: boolean) => {
    if (text.startsWith("/")) {
      runSlashCommand(text);
    } else {
      void chat.sendMessage({ message: text, thinkHarder, haiku: haikuCanSee !== null });
    }
  };

  const running = chat.busy || serverBusy;
  const stop = () => void chat.stopMessage().then(onStopped);

  return (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <Transcript
        entries={chat.entries}
        busy={chat.busy && !chat.waitingForApproval} // no thinking dots while it's waiting on you
        onAnswerApproval={(approvalId, answer) => void chat.answerApproval(approvalId, answer)}
        onBackgroundClick={() => inputRef.current?.focus()}
      />
      {serverBusy && !chat.busy && (
        <Box sx={{ paddingX: 2, color: "text.secondary", fontSize: 14 }}>
          Still working on an earlier message. Stop it to carry on.
        </Box>
      )}
      {haikuCanSee && <HaikuLabel canSee={haikuCanSee} />}
      <PromptBar
        inputRef={inputRef}
        disabled={running}
        running={running}
        onStop={stop}
        onClearScreen={chat.clearScreen}
        onSubmit={handleSubmit}
      />
    </Box>
  );
}
