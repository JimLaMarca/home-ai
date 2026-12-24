import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import type { PasswordResetDetails } from "../../../src/http/protocol.ts";
import { homeApi } from "#shared/home-client.ts";
import { readReply } from "#shared/request.ts";
import { LinkPage, linkToken } from "./LinkPage";
import { finishPasskeySetup } from "../passkeys/passkeys";
import { NewSignInFields } from "./NewSignInFields";

const checkPasswordReset = () => readReply(homeApi["password-resets"].check.$post({ json: { token: linkToken } }));

/**
 * Where someone sets up a new way to sign in. They're signed in as soon as it works.
 */
function NewSignInForm({ username }: PasswordResetDetails) {
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (password: string | null) => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      if (password === null) {
        const start = homeApi["password-resets"]["start-passkey"].$post({ json: { token: linkToken } });
        await finishPasskeySetup(await readReply(start));
      } else {
        await readReply(homeApi["password-resets"].accept.$post({ json: { token: linkToken, password } }));
      }
      window.location.replace("/");
    } catch (acceptError) {
      setError((acceptError as Error).message);
      setSubmitting(false);
    }
  };

  return (
    <Box
      component="form"
      onSubmit={(event) => event.preventDefault()}
      sx={{ display: "flex", flexDirection: "column", gap: 2.5 }}
    >
      <Typography variant="body2" color="text.secondary">
        Set up a new way to sign in as <strong>{username}</strong>. Your other devices get signed out, and however you
        signed in before stops working.
      </Typography>
      {error && <Alert severity="error">{error}</Alert>}
      {/* Hidden, so password managers know which account to save this for. */}
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
      <NewSignInFields
        passwordLabel="Save password"
        submitting={submitting}
        onSubmit={(password) => void submit(password)}
      />
    </Box>
  );
}

/**
 * The page a reset link opens.
 */
export function ResetPasswordPage() {
  return (
    <LinkPage title="New sign-in" checkLink={checkPasswordReset}>
      {({ username }, signedInAs) => (
        <>
          {signedInAs && signedInAs !== username && (
            <Alert severity="warning">
              This browser is signed in as {signedInAs}. Finishing this signs you in as {username} instead.
            </Alert>
          )}
          <NewSignInForm username={username} />
        </>
      )}
    </LinkPage>
  );
}
