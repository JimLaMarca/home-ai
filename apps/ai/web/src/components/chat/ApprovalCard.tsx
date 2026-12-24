import ShieldOutlinedIcon from "@mui/icons-material/ShieldOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import { describeCalendarDate } from "../../../../shared/calendar-date.ts";
import type { ApprovalAnswer } from "../../../../api/protocol.ts";
import type { TranscriptEntry } from "../../hooks/useChat";
import { ChangePreview } from "./ChangePreview";
import { ChangeRequestField } from "./ChangeRequestField";

type ApprovalEntry = Extract<TranscriptEntry, { kind: "approval" }>;

type ApprovalCardProps = {
  entry: ApprovalEntry;
  onAnswer: (approvalId: string, answer: ApprovalAnswer) => void;
};

const OUTCOME_TEXT: Record<string, string> = {
  approved: "✓ Approved",
  allowed_for_chat: "✓ Approved, and allowed for the rest of this chat",
  change_requested: "✎ Not yet, you asked for something different",
  declined: "✗ Cancelled, nothing was changed",
  no_answer: "✗ No answer in time, nothing was changed",
};

/**
 * A change the model wants to make, or a link it wants to open, waiting for your OK: what it is, and Approve / Allow for this
 * chat / Cancel. You can also say what to change, and it comes back with a new version. Nothing
 * happens until you approve.
 */
export function ApprovalCard({ entry, onAnswer }: ApprovalCardProps) {
  const isOpen = entry.state === "waiting" || entry.state === "sending";
  const send = (answer: ApprovalAnswer) => onAnswer(entry.approvalId, answer);

  return (
    <Box
      sx={{
        marginY: 1,
        marginLeft: "2ch",
        padding: 1.5,
        border: 1,
        borderColor: isOpen ? "warning.main" : "divider",
        borderRadius: 1,
        maxWidth: 640,
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, color: isOpen ? "warning.main" : "text.secondary" }}>
        <ShieldOutlinedIcon sx={{ fontSize: 18 }} />
        <span>{entry.title}</span>
      </Box>

      {entry.preview ? <ChangePreview text={entry.preview} /> : <ToolArguments args={entry.args} />}

      {isOpen && entry.link !== undefined && (
        <Box sx={{ marginTop: 1, color: "text.secondary" }}>
          You didn't type this link. Opening it sends the whole address to that site, so check that it has nothing
          private in it.
        </Box>
      )}

      {isOpen ? (
        <>
          <Stack direction="row" spacing={1} sx={{ marginTop: 1.5, flexWrap: "wrap", rowGap: 1 }}>
            <Button
              size="small"
              variant="contained"
              color="success"
              disabled={entry.state === "sending"}
              onClick={() => send({ decision: "approve" })}
            >
              Approve
            </Button>
            {entry.link === undefined && !entry.askEveryTime && (
              <Button
                size="small"
                variant="outlined"
                disabled={entry.state === "sending"}
                onClick={() => send({ decision: "allow_for_chat" })}
              >
                Allow for this chat
              </Button>
            )}
            <Button
              size="small"
              color="inherit"
              disabled={entry.state === "sending"}
              onClick={() => send({ decision: "decline" })}
            >
              Cancel
            </Button>
          </Stack>
          <ChangeRequestField
            disabled={entry.state === "sending"}
            onSend={(message) => send({ decision: "change", message })}
          />
        </>
      ) : (
        <Box
          sx={{
            marginTop: 1,
            color: entry.state === "approved" || entry.state === "allowed_for_chat" ? "success.main" : "text.secondary",
          }}
        >
          {entry.link !== undefined && entry.state === "declined"
            ? "✗ Cancelled, the link wasn't opened"
            : OUTCOME_TEXT[entry.state]}
          {entry.changeRequest && `: "${entry.changeRequest}"`}
        </Box>
      )}
    </Box>
  );
}

/**
 * The tool call's arguments in plain words: lists as bullets, dates with their weekday,
 * anything else as text.
 */
function ToolArguments({ args }: { args: Record<string, unknown> }) {
  return (
    <Box sx={{ marginTop: 1 }}>
      {Object.entries(args).map(([key, value]) => (
        <Box key={key}>
          <Box sx={{ color: "text.secondary" }}>{key}:</Box>
          {Array.isArray(value) ? (
            <Box component="ul" sx={{ margin: 0, paddingLeft: "3ch" }}>
              {value.map((item, index) => (
                <li key={index}>{describeListItem(item)}</li>
              ))}
            </Box>
          ) : (
            <Box sx={{ paddingLeft: "2ch" }}>
              {typeof value === "string" ? describeCalendarDate(value) : JSON.stringify(value)}
            </Box>
          )}
        </Box>
      ))}
    </Box>
  );
}

/**
 * One list entry as text. Models sometimes send {"name": "garlic"} instead of "garlic".
 */
function describeListItem(item: unknown): string {
  if (typeof item === "string") return item;
  if (item && typeof item === "object" && "name" in item && typeof item.name === "string") return item.name;
  return JSON.stringify(item);
}
