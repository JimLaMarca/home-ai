// The chat transcript and sending messages. Components render `entries` and call `send`;
// all the streaming and bookkeeping lives here.

import { useCallback, useRef, useState } from "react";
import { api, type ChatEvent } from "../api/client";

export type TranscriptEntry =
  | { id: number; kind: "user"; text: string }
  | { id: number; kind: "ai"; text: string }
  | { id: number; kind: "tool"; name: string; args: Record<string, unknown>; status: "running" | "ok" | "failed"; error?: string }
  | { id: number; kind: "info"; text: string }
  | { id: number; kind: "error"; text: string };

// Omit that works on each member of a union separately.
type NewEntry = TranscriptEntry extends infer E ? (E extends TranscriptEntry ? Omit<E, "id"> : never) : never;

export function useChat({ onSettled }: { onSettled?: () => void } = {}) {
  const [entries, setEntries] = useState<TranscriptEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const nextId = useRef(0);

  const add = useCallback((entry: NewEntry) => {
    setEntries((prev) => [...prev, { ...entry, id: nextId.current++ } as TranscriptEntry]);
  }, []);

  const handleEvent = useCallback(
    (event: ChatEvent) => {
      switch (event.type) {
        case "tool_call":
          add({ kind: "tool", name: event.name, args: event.args, status: "running" });
          break;
        case "tool_result":
          // Mark the oldest still-running call to this tool.
          setEntries((prev) => {
            const i = prev.findIndex((e) => e.kind === "tool" && e.name === event.name && e.status === "running");
            if (i < 0) return prev;
            const next = [...prev];
            next[i] = { ...(prev[i] as Extract<TranscriptEntry, { kind: "tool" }>), status: event.ok ? "ok" : "failed", error: event.error };
            return next;
          });
          break;
        case "answer":
          add({ kind: "ai", text: event.text });
          break;
        case "info":
          add({ kind: "info", text: event.text });
          break;
        case "error":
          add({ kind: "error", text: event.message });
          break;
      }
    },
    [add],
  );

  const send = useCallback(
    async (message: string) => {
      add({ kind: "user", text: message });
      setBusy(true);
      try {
        await api.chat(message, handleEvent);
      } catch (err) {
        add({ kind: "error", text: (err as Error).message });
      } finally {
        setBusy(false);
        onSettled?.();
      }
    },
    [add, handleEvent, onSettled],
  );

  const info = useCallback((text: string) => add({ kind: "info", text }), [add]);
  const error = useCallback((text: string) => add({ kind: "error", text }), [add]);
  const clear = useCallback(() => setEntries([]), []);

  return { entries, busy, send, info, error, clear };
}

export type Chat = ReturnType<typeof useChat>;
