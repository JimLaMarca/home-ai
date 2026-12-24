import Box from "@mui/material/Box";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import type { JobDetails } from "../../../../api/protocol.ts";
import { WEEKDAYS, type Weekday } from "./schedule";

export type Schedule = Pick<JobDetails, "days" | "date" | "time">;

/**
 * Picks when a job goes out: every week on some days, or once on a date.
 */
export function SchedulePicker({ schedule, onChange }: { schedule: Schedule; onChange: (schedule: Schedule) => void }) {
  const isOnce = schedule.date !== null;
  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <ToggleButtonGroup
        value={isOnce ? "once" : "weekly"}
        exclusive
        onChange={(_event, choice: "once" | "weekly" | null) =>
          choice && onChange({ ...schedule, days: [], date: choice === "once" ? "" : null })
        }
        fullWidth
        size="small"
        color="primary"
        aria-label="How often"
      >
        <ToggleButton value="weekly" sx={{ textTransform: "none" }}>
          Every week
        </ToggleButton>
        <ToggleButton value="once" sx={{ textTransform: "none" }}>
          Once
        </ToggleButton>
      </ToggleButtonGroup>
      {isOnce ? (
        <TextField
          label="Date"
          type="date"
          value={schedule.date}
          onChange={(event) => onChange({ ...schedule, date: event.target.value })}
          required
          slotProps={{ inputLabel: { shrink: true } }}
        />
      ) : (
        <ToggleButtonGroup
          value={schedule.days}
          onChange={(_event, days: Weekday[]) => onChange({ ...schedule, days })}
          fullWidth
          size="small"
          color="primary"
          aria-label="Days"
        >
          {WEEKDAYS.map((day) => (
            <ToggleButton key={day} value={day} aria-label={day} sx={{ textTransform: "none", paddingX: 0 }}>
              {day.slice(0, 3)}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      )}
      <TextField
        label="Time"
        type="time"
        value={schedule.time}
        onChange={(event) => onChange({ ...schedule, time: event.target.value })}
        required
        slotProps={{ inputLabel: { shrink: true } }}
      />
    </Box>
  );
}
