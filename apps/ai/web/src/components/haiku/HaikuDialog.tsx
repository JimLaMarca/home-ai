import DialogContentText from "@mui/material/DialogContentText";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormGroup from "@mui/material/FormGroup";
import Switch from "@mui/material/Switch";
import { useState } from "react";
import { ActionDialog } from "#shared/ActionDialog.tsx";
import { HAIKU_SWITCH_IDS, HAIKU_SWITCHES, type HaikuSwitch } from "../../../../shared/haiku-switches.ts";

type HaikuDialogProps = {
  onStart: (canSee: HaikuSwitch[]) => Promise<void>;
  onClose: () => void;
};

/**
 * Picks what Haiku can see, then starts a chat with it. Everything is on each time it opens.
 */
export function HaikuDialog({ onStart, onClose }: HaikuDialogProps) {
  const [canSee, setCanSee] = useState<HaikuSwitch[]>(HAIKU_SWITCH_IDS);

  const toggle = (id: HaikuSwitch) =>
    setCanSee(canSee.includes(id) ? canSee.filter((other) => other !== id) : [...canSee, id]);

  const start = async () => {
    await onStart(canSee);
    onClose();
  };

  return (
    <ActionDialog title="Start a chat with Haiku" confirmLabel="Start chat" onConfirm={start} onClose={onClose}>
      <DialogContentText variant="body2">
        Haiku runs at Anthropic, not on this computer, and costs a little. It gets your messages, your username, and
        what it looks up in the things you leave on.
      </DialogContentText>
      <FormGroup>
        {HAIKU_SWITCHES.map(({ id, label }) => (
          <FormControlLabel
            key={id}
            label={label}
            control={<Switch size="small" checked={canSee.includes(id)} onChange={() => toggle(id)} />}
            sx={{ marginLeft: 0, gap: 1, paddingY: 0.5 }}
          />
        ))}
      </FormGroup>
      <DialogContentText variant="body2">
        To change these later, start another Haiku chat. Jobs, the server's status and the house temperature always stay
        home.
      </DialogContentText>
    </ActionDialog>
  );
}
