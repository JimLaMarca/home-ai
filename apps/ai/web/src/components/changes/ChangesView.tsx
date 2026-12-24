import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import type { ChangeEntry } from "../../api/client";
import { useChanges } from "../../hooks/useChanges";
import { monoFont } from "../../../../../../web/shared/theme";
import { ChangeRow } from "./ChangeRow";

type ChangesViewProps = {
  tabIsShowing: boolean;
  /**
   * admins see everyone's changes, so each row says whose it was
   */
  showOwners: boolean;
};

/**
 * Everything home-ai changed after someone approved it, newest first, grouped by day.
 */
export function ChangesView({ tabIsShowing, showOwners }: ChangesViewProps) {
  const { changes, loading, error } = useChanges(tabIsShowing);

  return (
    <Box sx={{ height: "100%", overflowY: "auto", padding: 2, fontFamily: monoFont, fontSize: 14 }}>
      {error && <Alert severity="error">{error}</Alert>}
      {!loading && !error && changes.length === 0 && (
        <Box sx={{ color: "text.secondary" }}>
          No changes yet. Anything home-ai changes after you approve it shows up here.
        </Box>
      )}
      {groupByDay(changes).map(([day, dayChanges]) => (
        <Box key={day} sx={{ marginBottom: 2.5 }}>
          <Box sx={{ color: "secondary.main", marginBottom: 0.5 }}>{day}</Box>
          {dayChanges.map((change) => (
            <ChangeRow key={`${change.runId}-${change.ts}`} change={change} showOwner={showOwners} />
          ))}
        </Box>
      ))}
    </Box>
  );
}

/**
 * Groups changes (already newest first) under day labels like "Sun, Dec 20".
 *
 * @returns [day label, that day's changes] pairs, newest day first
 */
function groupByDay(changes: ChangeEntry[]): [string, ChangeEntry[]][] {
  const days = new Map<string, ChangeEntry[]>();
  for (const change of changes) {
    const day = new Date(change.ts).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    days.set(day, [...(days.get(day) ?? []), change]);
  }
  return [...days];
}
