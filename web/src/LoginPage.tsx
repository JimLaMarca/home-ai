import FingerprintIcon from "@mui/icons-material/Fingerprint";
import HomeIcon from "@mui/icons-material/Home";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Divider from "@mui/material/Divider";
import Paper from "@mui/material/Paper";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { homeApi } from "#shared/home-client.ts";
import { getPasskeyName } from "#shared/passkey-name.ts";
import { type LoginNotice, readReply } from "#shared/request.ts";
import { signInOptionsQuery, signInWithPasskey } from "./passkeys/passkeys";

const NOTICES: Record<LoginNotice, string> = {
  "session-ended": "Your session ended. Please sign in again.",
  "signed-out-everywhere": "Signed out on every device.",
};

const query = new URLSearchParams(window.location.search);
const notice = NOTICES[query.get("notice") as LoginNotice] as string | undefined;

/**
 * Goes to the page that sent us here, or the home page. The server checks the address first, so
 * a link to this page can't send you to some other site.
 */
async function continueToNextPage(): Promise<void> {
  const target = await readReply(homeApi["login-target"].$get({ query: { next: query.get("next") ?? "/" } }));
  window.location.replace(target.url);
}

/**
 * The sign-in page: Face ID first, and a username and password where those are allowed. Shows the server's message
 * when sign-in fails, like a wrong password or too many tries. If you're already signed in, it goes straight on to the next page.
 */
export function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const { data: options } = useQuery(signInOptionsQuery);

  useEffect(() => {
    // Someone arriving from a link on another site can land here while signed in, because the
    // browser holds back the login cookie on that first request.
    readReply(homeApi.auth.$get())
      .then((status) => (status.authenticated ? continueToNextPage() : undefined))
      .catch((requestError: Error) => setError(`Can't reach the server: ${requestError.message}`));
  }, []);

  /**
   * @param signIn does the signing in. The server sets the cookie
   */
  const signInAndContinue = async (signIn: () => Promise<unknown>) => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await signIn();
      await continueToNextPage();
    } catch (loginError) {
      setError((loginError as Error).message);
      setPassword("");
    } finally {
      setSubmitting(false);
    }
  };

  const submitPassword = (event: FormEvent) => {
    event.preventDefault();
    if (username && password)
      void signInAndContinue(() => readReply(homeApi.login.$post({ json: { username, password } })));
  };

  return (
    <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 2 }}>
      <Paper
        component="form"
        onSubmit={submitPassword}
        variant="outlined"
        sx={{ width: "100%", maxWidth: 360, padding: 4, display: "flex", flexDirection: "column", gap: 2.5 }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, color: "primary.main" }}>
          <HomeIcon />
          <Typography variant="h6" sx={{ fontWeight: 600 }}>
            Home
          </Typography>
        </Box>
        <Typography variant="body2" color="text.secondary">
          Sign in once for everything here.
        </Typography>

        {notice && !error && <Alert severity="info">{notice}</Alert>}
        {error && <Alert severity="error">{error}</Alert>}

        {options?.passkeys && (
          <Button
            variant="contained"
            size="large"
            startIcon={<FingerprintIcon />}
            onClick={() => void signInAndContinue(signInWithPasskey)}
            disabled={submitting}
          >
            Sign in with {getPasskeyName()}
          </Button>
        )}
        {options?.passkeys && options.passwords && <Divider>or</Divider>}
        {options && !options.passkeys && !options.passwords && (
          <Alert severity="error">This browser can't sign in here. Open this page in Safari or Chrome.</Alert>
        )}
        {options?.passwords && (
          <>
            <TextField
              label="Username"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus={!options?.passkeys} // on a phone it would open the keyboard over the Face ID button
              fullWidth
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              disabled={submitting}
            />
            <TextField
              label="Password"
              type="password"
              autoComplete="current-password"
              fullWidth
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={submitting}
            />
            <Button
              type="submit"
              variant={options?.passkeys ? "outlined" : "contained"}
              size="large"
              disabled={!username || !password || submitting}
              startIcon={submitting ? <CircularProgress size={16} color="inherit" /> : undefined}
            >
              Sign in
            </Button>
          </>
        )}
      </Paper>
    </Box>
  );
}
