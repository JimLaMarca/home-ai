import { useCallback, useRef, useState } from "react";
import { readSignedInReply } from "#shared/request.ts";
import type { ApprovalAnswer, ApprovalOutcome, ChatEvent, ChatRequest } from "../../../api/protocol.ts";
import { aiApi, sendChatMessage } from "../api/client";

/**
 * One line in the chat.
 */
export type TranscriptEntry =
  | { id: number; kind: "user"; text: string }
  | { id: number; kind: "ai"; text: string; links: string[] }
  | {
      id: number;
      kind: "tool";
      name: string;
      args: Record<string, unknown>;
      status: "running" | "ok" | "failed" | "declined";
      error?: string;
    }
  | {
      id: number;
      kind: "approval";
      approvalId: string;
      name: string;
      title: string;
      args: Record<string, unknown>;
      preview?: string; // exactly what would change, when the tool can say
      link?: string; // the link it wants to open, when that's the question
      askEveryTime?: boolean; // no "allow for this chat"
      state: "waiting" | "sending" | ApprovalOutcome;
      changeRequest?: string; // what you asked to change, once you have
    }
  | { id: number; kind: "info"; text: string }
  | { id: number; kind: "error"; text: string };

type ToolEntry = Extract<TranscriptEntry, { kind: "tool" }>;
type ApprovalEntry = Extract<TranscriptEntry, { kind: "approval" }>;

/**
 * A transcript entry before it gets its ID. (A plain Omit<TranscriptEntry, "id"> would merge
 * the kinds together, so this applies Omit to each kind separately.)
 */
type NewTranscriptEntry = TranscriptEntry extends infer Entry
  ? Entry extends TranscriptEntry
    ? Omit<Entry, "id">
    : never
  : never;

/**
 * The chat transcript and sending messages. Components just render `entries` and call
 * `sendMessage`; the streaming and bookkeeping all happen in here.
 *
 * @param onSettled called after each message finishes, whether it worked or not
 * @returns the entries to show, whether it's busy, whether a change is waiting for your OK, and the
 *   actions: sendMessage, answerApproval, addInfo, addError, clearScreen
 */
export function useChat({ onSettled }: { onSettled?: () => void } = {}) {
  const [entries, setEntries] = useState<TranscriptEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const nextId = useRef(0);
  const stream = useRef<AbortController | null>(null); // the reply being read right now

  const addEntry = useCallback((entry: NewTranscriptEntry) => {
    const id = nextId.current++;
    setEntries((previous) => [...previous, { ...entry, id } as TranscriptEntry]);
  }, []);

  /**
   * Marks the oldest still-running call to this tool as done, ok or failed.
   *
   * @param toolName which tool finished
   * @param status how it went
   * @param error what went wrong, when it failed
   */
  const finishToolCall = useCallback((toolName: string, status: ToolEntry["status"], error?: string) => {
    setEntries((previous) => {
      const index = previous.findIndex(
        (entry) => entry.kind === "tool" && entry.name === toolName && entry.status === "running",
      );
      if (index === -1) return previous;
      const updated = [...previous];
      updated[index] = { ...(previous[index] as ToolEntry), status, error };
      return updated;
    });
  }, []);

  /**
   * Updates an approval card's state.
   */
  const setApprovalState = useCallback((approvalId: string, state: ApprovalEntry["state"], changeRequest?: string) => {
    setEntries((previous) =>
      previous.map((entry) =>
        entry.kind === "approval" && entry.approvalId === approvalId ? { ...entry, state, changeRequest } : entry,
      ),
    );
  }, []);

  const handleChatEvent = useCallback(
    (event: ChatEvent) => {
      switch (event.type) {
        case "tool_call":
          addEntry({ kind: "tool", name: event.name, args: event.args, status: "running" });
          break;
        case "tool_result":
          if (event.declined) finishToolCall(event.name, "declined");
          else finishToolCall(event.name, event.ok ? "ok" : "failed", event.error);
          break;
        case "approval_request":
          addEntry({
            kind: "approval",
            approvalId: event.id,
            name: event.name,
            title: event.title,
            args: event.args,
            preview: event.preview,
            link: event.link,
            askEveryTime: event.askEveryTime,
            state: "waiting",
          });
          break;
        case "approval_result":
          setApprovalState(event.id, event.outcome, event.message);
          break;
        case "answer":
          addEntry({ kind: "ai", text: event.text, links: event.links });
          break;
        case "info":
          addEntry({ kind: "info", text: event.text });
          break;
        case "error":
          addEntry({ kind: "error", text: event.message });
          break;
      }
    },
    [addEntry, finishToolCall, setApprovalState],
  );

  /**
   * Sends a message to the agent and shows everything it does until the answer comes back.
   *
   * @param request the message, whether to think harder, and whether the page shows this is a Haiku chat
   */
  const sendMessage = useCallback(
    async (request: ChatRequest) => {
      addEntry({ kind: "user", text: request.message });
      setBusy(true);
      const controller = new AbortController();
      stream.current = controller;
      try {
        await sendChatMessage(request, handleChatEvent, controller.signal);
      } catch (error) {
        if (!controller.signal.aborted) addEntry({ kind: "error", text: (error as Error).message });
      } finally {
        setBusy(false);
        onSettled?.();
      }
    },
    [addEntry, handleChatEvent, onSettled],
  );

  /**
   * Asks the server to cancel what it's doing. If our copy of the reply has gone quiet (a phone
   * that slept, say), gives up on it too, so the prompt unlocks.
   */
  const stopMessage = useCallback(async () => {
    const controller = stream.current;
    try {
      await readSignedInReply(aiApi.stop.$post());
    } catch (error) {
      addEntry({ kind: "error", text: (error as Error).message });
      return;
    }
    setTimeout(() => controller?.abort(), 2000);
  }, [addEntry]);

  /**
   * Sends your answer to a change that's waiting for approval. The card updates when the server
   * confirms it (the approval_result event).
   */
  const answerApproval = useCallback(
    async (approvalId: string, answer: ApprovalAnswer) => {
      setApprovalState(approvalId, "sending");
      try {
        await readSignedInReply(aiApi.approve.$post({ json: { id: approvalId, ...answer } }));
      } catch (error) {
        setApprovalState(approvalId, "waiting");
        addEntry({ kind: "error", text: (error as Error).message });
      }
    },
    [addEntry, setApprovalState],
  );

  const waitingForApproval = entries.some(
    (entry) => entry.kind === "approval" && (entry.state === "waiting" || entry.state === "sending"),
  );

  const addInfo = useCallback((text: string) => addEntry({ kind: "info", text }), [addEntry]);
  const addError = useCallback((text: string) => addEntry({ kind: "error", text }), [addEntry]);
  const clearScreen = useCallback(() => setEntries([]), []);

  return {
    entries,
    busy,
    waitingForApproval,
    sendMessage,
    stopMessage,
    answerApproval,
    addInfo,
    addError,
    clearScreen,
  };
}

export type Chat = ReturnType<typeof useChat>;
