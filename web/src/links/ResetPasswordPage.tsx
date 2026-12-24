import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { useState, type FormEvent } from "react";
import type {
  AcceptPasswordResetRequest,
  AuthStatus,
  CheckPasswordResetRequest,
  PasswordResetDetails,
} from "../../../src/http/protocol.ts";
import { requestJson } from "../../shared/request";
import { LinkPage, linkToken } from "./LinkPage";
import { NewPasswordFields } from "./NewPasswordFields";

function sendToServer<Reply>(
  path: string,
  body: CheckPasswordResetRequest | AcceptPasswordResetRequest,
): Promise<Reply> {
  return requestJson<Reply>(path, { method: "POST", body: JSON.stringify(body) });
}

function checkPasswordReset(): Promise<PasswordResetDetails> {
  return sendToServer("/api/password-resets/check", { token: linkToken });
}

/**
 * Where someone picks a new password. They're signed in as soon as it works.
 */
function NewPasswordForm({ username }: PasswordResetDetails) {
  const [password, setPassword] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await sendToServer<AuthStatus>("/api/password-resets/accept", { token: linkToken, password });
      window.location.replace("/");
    } catch (acceptError) {
      setError((acceptError as Error).message);
      setSubmitting(false);
    }
  };

  return (
    <Box component="form" onSubmit={submit} sx={{ display: "flex", flexDirection: "column", gap: 2.5 }}>
      <Typography variant="body2" color="text.secondary">
        Pick a new password for <strong>{username}</strong>. Your other devices get signed out.
      </Typography>
      {error && <Alert severity="error">{error}</Alert>}
      {/* Hidden, so password managers know which account to save this for. */}
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
      <NewPasswordFields onChange={setPassword} disabled={submitting} autoFocus />
      <Button type="submit" variant="contained" size="large" disabled={!password || submitting}>
        Save password
      </Button>
    </Box>
  );
}

/**
 * The page a password reset link opens.
 */
export function ResetPasswordPage() {
  return (
    <LinkPage title="New password" checkLink={checkPasswordReset}>
      {({ username }, signedInAs) => (
        <>
          {signedInAs && signedInAs !== username && (
            <Alert severity="warning">
              This browser is signed in as {signedInAs}. Saving this password signs you in as {username} instead.
            </Alert>
          )}
          <NewPasswordForm username={username} />
        </>
      )}
    </LinkPage>
  );
}
