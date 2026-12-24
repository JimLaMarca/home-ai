import Box from "@mui/material/Box";
import { useEffect, useRef, type UIEvent } from "react";
import type { ApprovalDecision } from "../../api/client";
import type { TranscriptEntry } from "../../hooks/useChat";
import { monoFont } from "../../../../../../web/shared/theme";
import { ThinkingIndicator } from "./ThinkingIndicator";
import { TranscriptLine } from "./TranscriptLine";

/**
 * How close to the bottom (in pixels) still counts as "at the bottom".
 */
const STICK_TO_BOTTOM_THRESHOLD = 80;

type TranscriptProps = {
  entries: TranscriptEntry[];
  /**
   * shows the thinking dots
   */
  busy: boolean;
  onAnswerApproval: (approvalId: string, decision: ApprovalDecision, message?: string) => void;
  onBackgroundClick?: () => void;
};

/**
 * The scrolling terminal output. Sticks to the bottom as new lines come in, unless you've scrolled
 * up to read.
 */
export function Transcript({ entries, busy, onAnswerApproval, onBackgroundClick }: TranscriptProps) {
  const scrollBoxRef = useRef<HTMLDivElement>(null);
  const isAtBottom = useRef(true);

  // biome-ignore lint/correctness/useExhaustiveDependencies: it has to scroll whenever something new shows up
  useEffect(() => {
    const scrollBox = scrollBoxRef.current;
    if (scrollBox && isAtBottom.current) scrollBox.scrollTop = scrollBox.scrollHeight;
  }, [entries, busy]);

  const trackScrollPosition = (event: UIEvent<HTMLDivElement>) => {
    const scrollBox = event.currentTarget;
    const distanceFromBottom = scrollBox.scrollHeight - scrollBox.scrollTop - scrollBox.clientHeight;
    isAtBottom.current = distanceFromBottom < STICK_TO_BOTTOM_THRESHOLD;
  };

  // Clicking the terminal focuses the prompt, unless you're selecting text to copy.
  const focusPromptUnlessSelecting = () => {
    const selectedText = window.getSelection()?.toString();
    if (!selectedText) onBackgroundClick?.();
  };

  return (
    <Box
      ref={scrollBoxRef}
      role="log"
      aria-live="polite"
      onScroll={trackScrollPosition}
      onMouseUp={focusPromptUnlessSelecting}
      sx={{
        flex: 1,
        overflowY: "auto",
        paddingX: 2,
        paddingTop: 2,
        paddingBottom: 0.5,
        fontFamily: monoFont,
        fontSize: 14,
        lineHeight: 1.55,
        whiteSpace: "pre-wrap",
        wordBreak: "break-word",
      }}
    >
      {entries.map((entry) => (
        <TranscriptLine key={entry.id} entry={entry} onAnswerApproval={onAnswerApproval} />
      ))}
      {busy && <ThinkingIndicator />}
    </Box>
  );
}
