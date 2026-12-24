import TextField from "@mui/material/TextField";
import { useState } from "react";
import type { JobDetails, JobFormBody } from "../../../../api/protocol.ts";
import { ActionDialog } from "#shared/ActionDialog.tsx";
import { CheckboxGroup } from "#shared/CheckboxGroup.tsx";
import { SchedulePicker } from "./SchedulePicker";

type JobDialogProps = {
  /**
   * the job to edit, or null to add a new one
   */
  job: JobDetails | null;
  people: string[];
  onSave: (job: JobFormBody, replacedName: string | null) => Promise<unknown>;
  onClose: () => void;
};

/**
 * Adds a job, or edits one.
 */
export function JobDialog({ job, people, onSave, onClose }: JobDialogProps) {
  const [name, setName] = useState(job?.name ?? "");
  const [schedule, setSchedule] = useState({
    days: job?.days ?? [],
    date: job?.date ?? null,
    time: job?.time ?? "07:00",
  });
  const [sendTo, setSendTo] = useState(job?.sendTo ?? people.slice(0, 1));
  const [instructions, setInstructions] = useState(job?.instructions ?? "");
  const [nextTimeOnly, setNextTimeOnly] = useState(job?.nextTimeOnly.join("\n") ?? "");

  const save = async () => {
    await onSave(
      { name, ...schedule, sendTo, instructions, nextTimeOnly: splitLines(nextTimeOnly) },
      job?.name ?? null,
    );
    onClose();
  };

  return (
    <ActionDialog
      title={job ? `Edit ${job.name}` : "Add a job"}
      confirmLabel={job ? "Save" : "Add"}
      onConfirm={save}
      onClose={onClose}
    >
      <TextField
        label="Name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        required
        autoFocus={!job}
        margin="dense"
        slotProps={{ htmlInput: { maxLength: 60 } }}
      />
      <SchedulePicker schedule={schedule} onChange={setSchedule} />
      <CheckboxGroup
        label="Text it to"
        options={people.map((person) => ({ value: person, label: person }))}
        chosen={sendTo}
        onChange={setSendTo}
      />
      <TextField
        label="Instructions"
        placeholder={"Text me my open to-dos, then the weather"}
        helperText="Write it like you'd ask the AI, in the order you want it. It can look up your calendar, conflicts, to-dos, weather, severe weather alerts, room temperatures, Kitchen meals and recipes, groceries and sheets. To have it read a web page, put the full address in here."
        value={instructions}
        onChange={(event) => setInstructions(event.target.value)}
        required
        multiline
        minRows={5}
        slotProps={{ inputLabel: { shrink: true } }}
      />
      <TextField
        label="Include next time only"
        helperText="One thing per line. These go away once they've been sent."
        value={nextTimeOnly}
        onChange={(event) => setNextTimeOnly(event.target.value)}
        multiline
        minRows={2}
      />
    </ActionDialog>
  );
}

function splitLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}
