import { useCallback, useRef, useState } from "react";
import { api, type ChatEvent } from "../api/client";

/**
 * One line in the chat.
 */
export type TranscriptEntry =
  | { id: number; kind: "user"; text: string }
  | { id: number; kind: "ai"; text: string }
  | { id: number; kind: "tool"; name: string; args: Record<string, unknown>; status: "running" | "ok" | "failed"; error?: string }
  | { id: number; kind: "info"; text: string }
  | { id: number; kind: "error"; text: string };

type ToolEntry = Extract<TranscriptEntry, { kind: "tool" }>;

/**
 * A transcript entry before it gets its ID. (A plain Omit<TranscriptEntry, "id"> would merge
 * the kinds together, so this applies Omit to each kind separately.)
 */
type NewTranscriptEntry = TranscriptEntry extends infer Entry ? (Entry extends TranscriptEntry ? Omit<Entry, "id"> : never) : never;

/**
 * The chat transcript and sending messages. Components just render `entries` and call
 * `sendMessage`; the streaming and bookkeeping all happen in here.
 *
 * @param onSettled called after each message finishes, whether it worked or not
 * @returns the entries to show, whether it's busy, and the actions: sendMessage, addInfo, addError,
 *   clearScreen
 */
export function useChat({ onSettled }: { onSettled?: () => void } = {}) {
  const [entries, setEntries] = useState<TranscriptEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const nextId = useRef(0);

  const addEntry = useCallback((entry: NewTranscriptEntry) => {
    const id = nextId.current++;
    setEntries((previous) => [...previous, { ...entry, id } as TranscriptEntry]);
  }, []);

  /**
   * Marks the oldest still-running call to this tool as done, ok or failed.
   *
   * @param toolName which tool finished
   * @param ok whether it worked
   * @param error what went wrong, when it didn't
   */
  const finishToolCall = useCallback((toolName: string, ok: boolean, error?: string) => {
    setEntries((previous) => {
      const index = previous.findIndex((entry) => entry.kind === "tool" && entry.name === toolName && entry.status === "running");
      if (index === -1) return previous;
      const updated = [...previous];
      updated[index] = { ...(previous[index] as ToolEntry), status: ok ? "ok" : "failed", error };
      return updated;
    });
  }, []);

  const handleChatEvent = useCallback(
    (event: ChatEvent) => {
      switch (event.type) {
        case "tool_call":
          addEntry({ kind: "tool", name: event.name, args: event.args, status: "running" });
          break;
        case "tool_result":
          finishToolCall(event.name, event.ok, event.error);
          break;
        case "answer":
          addEntry({ kind: "ai", text: event.text });
          break;
        case "info":
          addEntry({ kind: "info", text: event.text });
          break;
        case "error":
          addEntry({ kind: "error", text: event.message });
          break;
      }
    },
    [addEntry, finishToolCall],
  );

  /**
   * Sends a message to the agent and shows everything it does until the answer comes back.
   */
  const sendMessage = useCallback(
    async (message: string) => {
      addEntry({ kind: "user", text: message });
      setBusy(true);
      try {
        await api.sendChatMessage(message, handleChatEvent);
      } catch (error) {
        addEntry({ kind: "error", text: (error as Error).message });
      } finally {
        setBusy(false);
        onSettled?.();
      }
    },
    [addEntry, handleChatEvent, onSettled],
  );

  const addInfo = useCallback((text: string) => addEntry({ kind: "info", text }), [addEntry]);
  const addError = useCallback((text: string) => addEntry({ kind: "error", text }), [addEntry]);
  const clearScreen = useCallback(() => setEntries([]), []);

  return { entries, busy, sendMessage, addInfo, addError, clearScreen };
}

export type Chat = ReturnType<typeof useChat>;
