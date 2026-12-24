import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormHelperText from "@mui/material/FormHelperText";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import { ActionDialog } from "#shared/ActionDialog.tsx";
import { useMyCalendar } from "./useMyCalendar";

/**
 * Adds your own calendar, and picks who sees it.
 */
export function MyCalendarDialog({ onClose }: { onClose: () => void }) {
  const { calendar, error, save, remove } = useMyCalendar();
  const [link, setLink] = useState("");
  const [newIsShared, setNewIsShared] = useState<boolean | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const isAdded = calendar?.isAdded ?? false;
  const isShared = newIsShared ?? calendar?.isShared ?? false;
  const problem = removeError ?? error?.message;

  const saveAndClose = async () => {
    await save({ link, isShared });
    onClose();
  };
  const removeAndClose = async () => {
    try {
      await remove();
      onClose();
    } catch (requestError) {
      setRemoveError((requestError as Error).message);
    }
  };

  return (
    <ActionDialog
      title="My calendar"
      confirmLabel={isAdded ? "Save" : "Add"}
      onConfirm={saveAndClose}
      onClose={onClose}
    >
      {problem && <Alert severity="error">{problem}</Alert>}
      {isAdded && (
        <Alert severity="success">{calendar?.name ? `Added: ${calendar.name}` : "Your calendar is added."}</Alert>
      )}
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
          control={<Switch checked={isShared} onChange={(event) => setNewIsShared(event.target.checked)} />}
          label="Show on Family Hub"
        />
        <FormHelperText>
          {isShared
            ? "Everyone on Family Hub sees your events. They're also in everyone's chat, and in any text from a job."
            : "Your events are only in your own chat, and in texts that go to just you. Texts are sent from the Messages app on the server, so whoever runs it can read them there."}
        </FormHelperText>
      </div>
      {isAdded && (
        <Button color="error" onClick={() => void removeAndClose()} sx={{ alignSelf: "flex-start" }}>
          Remove my calendar
        </Button>
      )}
    </ActionDialog>
  );
}
