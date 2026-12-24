import FingerprintIcon from "@mui/icons-material/Fingerprint";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { getPasskeyName } from "#shared/passkey-name.ts";
import { signInOptionsQuery } from "../passkeys/passkeys";
import { NewPasswordFields } from "./NewPasswordFields";

type NewSignInFieldsProps = {
  /**
   * what the button says when they pick a password, like "Create account"
   */
  passwordLabel: string;
  /**
   * true while the rest of the form isn't filled in
   */
  isIncomplete?: boolean;
  submitting: boolean;
  /**
   * @param password the one they picked, or null for a passkey
   */
  onSubmit: (password: string | null) => void;
};

/**
 * Picks how someone signs in from now on: Face ID, or a password where those are allowed.
 */
export function NewSignInFields({ passwordLabel, isIncomplete = false, submitting, onSubmit }: NewSignInFieldsProps) {
  const { data: options, error } = useQuery(signInOptionsQuery);
  const [prefersPassword, setPrefersPassword] = useState(false);
  const [password, setPassword] = useState<string | null>(null);

  if (error) return <Alert severity="error">{error.message}</Alert>;
  if (!options) return null;
  if (!options.passkeys && !options.passwords)
    return <Alert severity="error">This browser can't sign in here. Open the link in Safari or Chrome.</Alert>;

  if (options.passkeys && !prefersPassword)
    return (
      <>
        <Button
          variant="contained"
          size="large"
          startIcon={<FingerprintIcon />}
          onClick={() => onSubmit(null)}
          disabled={isIncomplete || submitting}
        >
          Set up {getPasskeyName()}
        </Button>
        {options.passwords && (
          <Button color="inherit" onClick={() => setPrefersPassword(true)} disabled={submitting}>
            Use a password instead
          </Button>
        )}
      </>
    );

  return (
    <>
      <NewPasswordFields onChange={setPassword} disabled={submitting} />
      <Button
        variant="contained"
        size="large"
        type="submit"
        onClick={(event) => {
          event.preventDefault();
          onSubmit(password);
        }}
        disabled={isIncomplete || !password || submitting}
      >
        {passwordLabel}
      </Button>
    </>
  );
}
