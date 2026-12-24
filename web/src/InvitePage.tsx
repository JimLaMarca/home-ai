import HomeIcon from "@mui/icons-material/Home";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Paper from "@mui/material/Paper";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useEffect, useState, type FormEvent } from "react";
import { getPasswordProblem, getUsernameProblem } from "../../src/auth/account-rules.ts";
import type { AcceptInviteRequest, AuthStatus, CheckInviteRequest, CheckUsernameRequest, InviteDetails, UsernameCheck } from "../../src/http/protocol.ts";
import { requestJson } from "../shared/request";

const token = window.location.hash.slice(1);

function sendToServer<Reply>(path: string, body: CheckInviteRequest | CheckUsernameRequest | AcceptInviteRequest): Promise<Reply> {
  return requestJson<Reply>(path, { method: "POST", body: JSON.stringify(body) });
}

/**
 * Where someone picks their username and password. They're signed in as soon as it works.
 */
function CreateAccountForm({ invite }: { invite: InviteDetails }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [repeatedPassword, setRepeatedPassword] = useState("");
  const [usernameProblem, setUsernameProblem] = useState<string | null>(null);
  const [passwordProblem, setPasswordProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const isMismatch = repeatedPassword !== "" && repeatedPassword !== password;
  const isReady = username !== "" && getPasswordProblem(password) === null && repeatedPassword === password && !usernameProblem && !submitting;

  /**
   * Checks the username's spelling, then asks the server if it's free.
   */
  const checkUsername = async (name: string) => {
    if (!name) return;
    const spellingProblem = getUsernameProblem(name);
    if (spellingProblem) return setUsernameProblem(spellingProblem);
    try {
      const { problem } = await sendToServer<UsernameCheck>("/api/invites/check-username", { token, username: name });
      setUsernameProblem(problem);
    } catch (checkError) {
      setError((checkError as Error).message);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!isReady) return;
    setSubmitting(true);
    setError(null);
    try {
      await sendToServer<AuthStatus>("/api/invites/accept", { token, username, password });
      window.location.replace("/");
    } catch (acceptError) {
      setError((acceptError as Error).message);
      setSubmitting(false);
    }
  };

  return (
    <Box component="form" onSubmit={submit} sx={{ display: "flex", flexDirection: "column", gap: 2.5 }}>
      <Typography variant="body2" color="text.secondary">
        {invite.invitedBy} invited you{invite.appNames.length > 0 && ` to use ${invite.appNames.join(" and ")}`}. Pick a username and password.
      </Typography>
      {error && <Alert severity="error">{error}</Alert>}
      <TextField
        label="Username"
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoFocus
        error={usernameProblem !== null}
        helperText={usernameProblem ?? "You can't change it later."}
        value={username}
        onChange={(event) => {
          setUsername(event.target.value);
          setUsernameProblem(null);
        }}
        onBlur={(event) => void checkUsername(event.target.value)}
        disabled={submitting}
      />
      <TextField
        label="Password"
        type="password"
        autoComplete="new-password"
        error={passwordProblem !== null}
        helperText={passwordProblem ?? "At least 10 characters."}
        value={password}
        onChange={(event) => {
          setPassword(event.target.value);
          setPasswordProblem(null);
        }}
        onBlur={() => setPasswordProblem(password ? getPasswordProblem(password) : null)}
        disabled={submitting}
      />
      <TextField
        label="Password again"
        type="password"
        autoComplete="new-password"
        error={isMismatch}
        helperText={isMismatch ? "The passwords don't match." : undefined}
        value={repeatedPassword}
        onChange={(event) => setRepeatedPassword(event.target.value)}
        disabled={submitting}
      />
      <Button type="submit" variant="contained" size="large" disabled={!isReady}>
        Create account
      </Button>
    </Box>
  );
}

/**
 * The page an invite link opens. It checks the link first, so nobody fills in the form for
 * nothing.
 */
export function InvitePage() {
  const [invite, setInvite] = useState<InviteDetails | null>(null);
  const [signedInAs, setSignedInAs] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    sendToServer<InviteDetails>("/api/invites/check", { token })
      .then(setInvite)
      .catch((requestError: Error) => setError(requestError.message));
    requestJson<AuthStatus>("/api/auth")
      .then((status) => setSignedInAs(status.user))
      .catch(() => {}); // only used for a warning
  }, []);

  return (
    <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 2 }}>
      <Paper variant="outlined" sx={{ width: "100%", maxWidth: 380, padding: 4, display: "flex", flexDirection: "column", gap: 2.5 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, color: "primary.main" }}>
          <HomeIcon />
          <Typography component="h1" variant="h6" sx={{ fontWeight: 600 }}>
            Welcome
          </Typography>
        </Box>
        {error && <Alert severity="error">{error}</Alert>}
        {!invite && !error && <CircularProgress sx={{ marginX: "auto" }} />}
        {invite && signedInAs && (
          <Alert severity="warning">
            This browser is signed in as {signedInAs}. Making this account signs you out and uses up the invite.
          </Alert>
        )}
        {invite && <CreateAccountForm invite={invite} />}
      </Paper>
    </Box>
  );
}
