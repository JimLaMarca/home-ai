import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import { getUsernameProblem } from "../../../src/auth/account-rules.ts";
import type { InviteDetails } from "../../../src/http/protocol.ts";
import { homeApi } from "#shared/home-client.ts";
import { readReply } from "#shared/request.ts";
import { LinkPage, linkToken } from "./LinkPage";
import { finishPasskeySetup } from "../passkeys/passkeys";
import { NewSignInFields } from "./NewSignInFields";

const checkInvite = () => readReply(homeApi.invites.check.$post({ json: { token: linkToken } }));

/**
 * Where someone picks their username, and how they sign in. They're signed in as soon as it works.
 */
function CreateAccountForm({ invite }: { invite: InviteDetails }) {
  const [username, setUsername] = useState("");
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
      const { problem } = await readReply(
        homeApi.invites["check-username"].$post({ json: { token: linkToken, username: name } }),
      );
      setUsernameProblem(problem);
    } catch (checkError) {
      setError((checkError as Error).message);
    }
  };

  const submit = async (password: string | null) => {
    if (!username || usernameProblem || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      if (password === null) {
        const start = homeApi.invites["start-passkey"].$post({ json: { token: linkToken, username } });
        await finishPasskeySetup(await readReply(start));
      } else {
        await readReply(homeApi.invites.accept.$post({ json: { token: linkToken, username, password } }));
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
        {invite.invitedBy} invited you{invite.appNames.length > 0 && ` to use ${invite.appNames.join(" and ")}`}. Pick a
        username, and how you want to sign in.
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
      <NewSignInFields
        passwordLabel="Create account"
        isIncomplete={!username || usernameProblem !== null}
        submitting={submitting}
        onSubmit={(password) => void submit(password)}
      />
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
