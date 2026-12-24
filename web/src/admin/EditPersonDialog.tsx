import FormControlLabel from "@mui/material/FormControlLabel";
import FormHelperText from "@mui/material/FormHelperText";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Box from "@mui/material/Box";
import { useState } from "react";
import type { ChangePersonRequest, PeopleList, Person } from "../../../src/http/protocol.ts";
import { ActionDialog } from "#shared/ActionDialog.tsx";
import { AppChoices } from "./AppChoices";

type EditPersonDialogProps = {
  person: Person;
  isYou: boolean;
  apps: PeopleList["apps"];
  onSave: (change: ChangePersonRequest) => Promise<unknown>;
  onClose: () => void;
};

/**
 * Changes which apps someone can open, where they get texts, and whether they're an admin.
 */
export function EditPersonDialog({ person, isYou, apps, onSave, onClose }: EditPersonDialogProps) {
  const [textAddress, setTextAddress] = useState(person.textAddress);
  const [isAdmin, setIsAdmin] = useState(person.admin);
  const [opensEveryApp, setOpensEveryApp] = useState(person.apps === null);
  const [chosenApps, setChosenApps] = useState(person.apps ?? apps.map((app) => app.id));

  const save = async () => {
    await onSave({ textAddress, apps: opensEveryApp ? null : chosenApps, ...(isYou ? {} : { admin: isAdmin }) });
    onClose();
  };

  return (
    <ActionDialog title={`Edit ${person.username}`} confirmLabel="Save" onConfirm={save} onClose={onClose}>
      <FormControlLabel
        label="Every app, including new ones"
        control={<Switch checked={opensEveryApp} onChange={(event) => setOpensEveryApp(event.target.checked)} />}
      />
      {!opensEveryApp && <AppChoices apps={apps} chosen={chosenApps} onChange={setChosenApps} />}
      <TextField
        label="Phone number"
        type="tel"
        helperText="For the texts that jobs send. Leave it empty for no texts."
        value={textAddress}
        onChange={(event) => setTextAddress(event.target.value)}
        slotProps={{ htmlInput: { autoComplete: "off" } }}
      />
      <Box>
        <FormControlLabel
          label="Admin"
          disabled={isYou}
          control={<Switch checked={isAdmin} onChange={(event) => setIsAdmin(event.target.checked)} />}
        />
        <FormHelperText>
          {isYou
            ? "You can't change this for yourself."
            : "Admins can manage people and see everyone's AI logs. They're admins in Kitchen too, from their next sign-in there."}
        </FormHelperText>
      </Box>
    </ActionDialog>
  );
}
