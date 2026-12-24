import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import type { ChangeEntry } from "../../../../api/protocol.ts";

/**
 * One approved change: when, who (for admins), which tool, and what it did.
 */
export function ChangeRow({ change, showOwner }: { change: ChangeEntry; showOwner: boolean }) {
  const time = new Date(change.ts).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return (
    <Box sx={{ display: "flex", gap: 1.5, paddingY: 0.75, borderBottom: 1, borderColor: "divider" }}>
      <Box sx={{ color: "text.secondary", flex: "none", width: "8ch" }}>{time}</Box>
      <Box sx={{ minWidth: 0 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
          <Box component="span" sx={{ color: "warning.main" }}>
            {change.tool}
          </Box>
          {showOwner && <Chip size="small" variant="outlined" label={change.user ?? "terminal / local"} />}
          {change.approval === "allowed_for_chat" && <Chip size="small" variant="outlined" label="allowed for chat" />}
        </Box>
        <Box sx={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
          {change.result || JSON.stringify(change.args)}
        </Box>
      </Box>
    </Box>
  );
}
