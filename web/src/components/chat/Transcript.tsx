import Box from "@mui/material/Box";
import { useEffect, useRef } from "react";
import type { TranscriptEntry } from "../../hooks/useChat";
import { monoFont } from "../../theme";
import { ThinkingIndicator } from "./ThinkingIndicator";
import { TranscriptLine } from "./TranscriptLine";

type Props = {
  entries: TranscriptEntry[];
  busy: boolean;
  onBackgroundClick?: () => void;
};

/** The scrolling terminal output. Sticks to the bottom unless you've scrolled up to read. */
export function Transcript({ entries, busy, onBackgroundClick }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  useEffect(() => {
    const el = ref.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [entries, busy]);

  return (
    <Box
      ref={ref}
      role="log"
      aria-live="polite"
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
      onMouseUp={() => {
        // Clicking the terminal focuses the prompt, unless you're selecting text to copy.
        if (!window.getSelection()?.toString()) onBackgroundClick?.();
      }}
      sx={{
        flex: 1,
        overflowY: "auto",
        px: 2,
        pt: 2,
        pb: 0.5,
        fontFamily: monoFont,
        fontSize: 14,
        lineHeight: 1.55,
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
      }}
    >
      {entries.map((entry) => (
        <TranscriptLine key={entry.id} entry={entry} />
      ))}
      {busy && <ThinkingIndicator />}
    </Box>
  );
}
