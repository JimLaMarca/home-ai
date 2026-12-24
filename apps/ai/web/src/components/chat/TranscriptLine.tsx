import CancelIcon from "@mui/icons-material/Cancel";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import type { ApprovalDecision } from "../../api/client";
import type { TranscriptEntry } from "../../hooks/useChat";
import { ApprovalCard } from "./ApprovalCard";
import { MarkdownMessage } from "./MarkdownMessage";

/**
 * One line of the transcript, styled like terminal output. AI replies render their Markdown;
 * tool calls show as "↳ tool_name {args}" with their status; changes waiting for your OK show as
 * an approval card.
 */
export function TranscriptLine({
  entry,
  onAnswerApproval,
}: {
  entry: TranscriptEntry;
  onAnswerApproval: (approvalId: string, decision: ApprovalDecision, message?: string) => void;
}) {
  switch (entry.kind) {
    case "user":
      return (
        <Box sx={{ marginTop: 1.75 }}>
          <Box component="span" sx={{ color: "primary.main" }}>
            you ›{" "}
          </Box>
          {entry.text}
        </Box>
      );
    case "ai":
      return (
        <Box sx={{ marginTop: 1 }}>
          <Box sx={{ color: "secondary.main" }}>ai ›</Box>
          <MarkdownMessage text={entry.text} safeLinks={entry.links} />
        </Box>
      );
    case "tool":
      return (
        <Box sx={{ color: "text.secondary", paddingLeft: "2ch", display: "flex", alignItems: "center", gap: 1 }}>
          <span>
            ↳{" "}
            <Box component="span" sx={{ color: "warning.main" }}>
              {entry.name}
            </Box>{" "}
            {JSON.stringify(entry.args)}
          </span>
          {entry.status === "running" && <CircularProgress size={10} color="inherit" />}
          {entry.status === "ok" && <CheckCircleIcon sx={{ fontSize: 14, color: "success.main" }} />}
          {entry.status === "declined" && <Box component="span">not approved</Box>}
          {entry.status === "failed" && (
            <Box component="span" sx={{ color: "error.main", display: "inline-flex", alignItems: "center", gap: 0.5 }}>
              <CancelIcon sx={{ fontSize: 14 }} />
              {entry.error}
            </Box>
          )}
        </Box>
      );
    case "approval":
      return <ApprovalCard entry={entry} onAnswer={onAnswerApproval} />;
    case "info":
      return <Box sx={{ color: "text.secondary" }}>{entry.text}</Box>;
    case "error":
      return <Box sx={{ color: "error.main", marginTop: 1 }}>[error] {entry.text}</Box>;
  }
}
