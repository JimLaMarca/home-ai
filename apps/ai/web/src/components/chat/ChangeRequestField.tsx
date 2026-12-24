import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import InputBase from "@mui/material/InputBase";
import { useState, type FormEvent } from "react";

type ChangeRequestFieldProps = {
  disabled: boolean;
  onSend: (message: string) => void;
};

/**
 * The line on an approval card for saying what to change instead of a plain yes or no, like "I
 * already have garlic, add the rest".
 */
export function ChangeRequestField({ disabled, onSend }: ChangeRequestFieldProps) {
  const [message, setMessage] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (message.trim()) onSend(message.trim());
  };

  return (
    // The transcript moves the cursor to the prompt when it's clicked, so clicks in here stay here.
    <Box
      component="form"
      onSubmit={submit}
      onMouseUp={(event) => event.stopPropagation()}
      sx={{ display: "flex", gap: 1, marginTop: 1.5 }}
    >
      <InputBase
        fullWidth
        value={message}
        disabled={disabled}
        onChange={(event) => setMessage(event.target.value)}
        placeholder="or say what to change"
        inputProps={{ "aria-label": "What to change", maxLength: 1000 }}
        sx={{ font: "inherit", paddingX: 1, border: 1, borderColor: "divider", borderRadius: 1 }}
      />
      <Button type="submit" size="small" variant="outlined" disabled={disabled || !message.trim()}>
        Send
      </Button>
    </Box>
  );
}
