import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useState, type FormEvent } from "react";
import { getUsernameProblem } from "../../../src/auth/account-rules.ts";
import type {
  AcceptInviteRequest,
  AuthStatus,
  CheckInviteRequest,
  CheckUsernameRequest,
  InviteDetails,
  UsernameCheck,
} from "../../../src/http/protocol.ts";
import { requestJson } from "../../shared/request";
import { LinkPage, linkToken } from "./LinkPage";
import { NewPasswordFields } from "./NewPasswordFields";

function sendToServer<Reply>(
  path: string,
  body: CheckInviteRequest | CheckUsernameRequest | AcceptInviteRequest,
): Promise<Reply> {
  return requestJson<Reply>(path, { method: "POST", body: JSON.stringify(body) });
}

function checkInvite(): Promise<InviteDetails> {
  return sendToServer("/api/invites/check", { token: linkToken });
}

/**
 * Where someone picks their username and password. They're signed in as soon as it works.
 */
function CreateAccountForm({ invite }: { invite: InviteDetails }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState<string | null>(null);
  const [usernameProblem, setUsernameProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  /**
   * Checks the username's spelling, then asks the server if it's free.
   */
  const checkUsername = async (name: string) => {
    if (!name) return;
    const spellingProblem = getUsernameProblem(name);
    if (spellingProblem) return setUsernameProblem(spellingProblem);
    try {
      const { problem } = await sendToServer<UsernameCheck>("/api/invites/check-username", {
        token: linkToken,
        username: name,
      });
      setUsernameProblem(problem);
    } catch (checkError) {
      setError((checkError as Error).message);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!username || !password || usernameProblem || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await sendToServer<AuthStatus>("/api/invites/accept", { token: linkToken, username, password });
      window.location.replace("/");
    } catch (acceptError) {
      setError((acceptError as Error).message);
      setSubmitting(false);
    }
  };

  return (
    <Box component="form" onSubmit={submit} sx={{ display: "flex", flexDirection: "column", gap: 2.5 }}>
      <Typography variant="body2" color="text.secondary">
        {invite.invitedBy} invited you{invite.appNames.length > 0 && ` to use ${invite.appNames.join(" and ")}`}. Pick a
        username and password.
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
      <NewPasswordFields onChange={setPassword} disabled={submitting} />
      <Button
        type="submit"
        variant="contained"
        size="large"
        disabled={!username || !password || usernameProblem !== null || submitting}
      >
        Create account
      </Button>
    </Box>
  );
}

/**
 * The page an invite link opens.
 */
export function InvitePage() {
  return (
    <LinkPage title="Welcome" checkLink={checkInvite}>
      {(invite, signedInAs) => (
        <>
          {signedInAs && (
            <Alert severity="warning">
              This browser is signed in as {signedInAs}. Making this account signs you out and uses up the invite.
            </Alert>
          )}
          <CreateAccountForm invite={invite} />
        </>
      )}
    </LinkPage>
  );
}
