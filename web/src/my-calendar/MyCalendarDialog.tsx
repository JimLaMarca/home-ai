import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormHelperText from "@mui/material/FormHelperText";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useEffect, useState } from "react";
import type { MyCalendar, SaveCalendarRequest } from "../../../src/http/protocol.ts";
import { ActionDialog } from "../../shared/ActionDialog";
import { requestJson } from "../../shared/request";

/**
 * Adds your own calendar, and picks who sees it.
 */
export function MyCalendarDialog({ onClose }: { onClose: () => void }) {
  const [saved, setSaved] = useState<MyCalendar | null>(null);
  const [link, setLink] = useState("");
  const [isShared, setIsShared] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    requestJson<MyCalendar>("/api/my-calendar")
      .then((calendar) => {
        setSaved(calendar);
        setIsShared(calendar.isShared);
      })
      .catch((requestError: Error) => setError(requestError.message));
  }, []);

  const save = async () => {
    const body: SaveCalendarRequest = { link, isShared };
    await requestJson<MyCalendar>("/api/my-calendar", { method: "POST", body: JSON.stringify(body) });
    onClose();
  };
  const remove = async () => {
    try {
      await requestJson<MyCalendar>("/api/my-calendar", { method: "DELETE" });
      onClose();
    } catch (requestError) {
      setError((requestError as Error).message);
    }
  };

  const isAdded = saved?.isAdded ?? false;
  return (
    <ActionDialog title="My calendar" confirmLabel={isAdded ? "Save" : "Add"} onConfirm={save} onClose={onClose}>
      {error && <Alert severity="error">{error}</Alert>}
      {isAdded && <Alert severity="success">{saved?.name ? `Added: ${saved.name}` : "Your calendar is added."}</Alert>}
      <Typography variant="body2" color="text.secondary">
        In Google Calendar on a computer, open Settings and pick your calendar on the left. Under "Integrate calendar",
        copy "Secret address in iCal format".
      </Typography>
      <TextField
        label={isAdded ? "New link" : "Calendar link"}
        helperText={
          isAdded
            ? "Leave this empty to keep the calendar you have."
            : "Treat it like a password: anyone with it can read your calendar."
        }
        required={!isAdded}
        value={link}
        onChange={(event) => setLink(event.target.value)}
        slotProps={{ htmlInput: { autoComplete: "off", spellCheck: false } }}
      />
      <div>
        <FormControlLabel
          control={<Switch checked={isShared} onChange={(event) => setIsShared(event.target.checked)} />}
          label="Show on Family Hub"
        />
        <FormHelperText>
          {isShared
            ? "Everyone on Family Hub sees your events. They're also in everyone's chat, and in any text from a job."
            : "Your events are only in your own chat, and in texts that go to just you."}
        </FormHelperText>
      </div>
      {isAdded && (
        <Button color="error" onClick={() => void remove()} sx={{ alignSelf: "flex-start" }}>
          Remove my calendar
        </Button>
      )}
    </ActionDialog>
  );
}
