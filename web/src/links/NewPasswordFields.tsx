import TextField from "@mui/material/TextField";
import { useState } from "react";
import { getPasswordProblem, MIN_PASSWORD_LENGTH } from "../../../src/auth/account-rules.ts";

type NewPasswordFieldsProps = {
  disabled: boolean;
  autoFocus?: boolean;
  /**
   * @param password the new password, or null while it isn't allowed or the two don't match
   */
  onChange: (password: string | null) => void;
};

/**
 * Two boxes for picking a password.
 */
export function NewPasswordFields({ disabled, autoFocus = false, onChange }: NewPasswordFieldsProps) {
  const [password, setPassword] = useState("");
  const [repeatedPassword, setRepeatedPassword] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const isMismatch = repeatedPassword !== "" && repeatedPassword !== password;

  const reportPassword = (first: string, second: string) =>
    onChange(first === second && getPasswordProblem(first) === null ? first : null);

  return (
    <>
      <TextField
        label="Password"
        type="password"
        autoComplete="new-password"
        autoFocus={autoFocus}
        error={problem !== null}
        helperText={problem ?? `At least ${MIN_PASSWORD_LENGTH} characters.`}
        value={password}
        onChange={(event) => {
          setPassword(event.target.value);
          setProblem(null);
          reportPassword(event.target.value, repeatedPassword);
        }}
        onBlur={() => setProblem(password ? getPasswordProblem(password) : null)}
        disabled={disabled}
      />
      <TextField
        label="Password again"
        type="password"
        autoComplete="new-password"
        error={isMismatch}
        helperText={isMismatch ? "The passwords don't match." : undefined}
        value={repeatedPassword}
        onChange={(event) => {
          setRepeatedPassword(event.target.value);
          reportPassword(password, event.target.value);
        }}
        disabled={disabled}
      />
    </>
  );
}
