import TerminalIcon from "@mui/icons-material/Terminal";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Paper from "@mui/material/Paper";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useState, type FormEvent } from "react";

type Props = {
  onLogin: (username: string, password: string) => Promise<void>;
  notice?: string;
};

export function LoginPage({ onLogin, notice }: Props) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!username || !password || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onLogin(username, password);
    } catch (err) {
      setError((err as Error).message);
      setPassword("");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", p: 2 }}>
      <Paper
        component="form"
        onSubmit={submit}
        variant="outlined"
        sx={{ width: "100%", maxWidth: 360, p: 4, display: "flex", flexDirection: "column", gap: 2.5 }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, color: "primary.main" }}>
          <TerminalIcon />
          <Typography variant="h6" sx={{ fontWeight: 600 }}>
            home-ai
          </Typography>
        </Box>
        <Typography variant="body2" color="text.secondary">
          Sign in to use your home assistant.
        </Typography>

        {notice && !error && <Alert severity="info">{notice}</Alert>}
        {error && <Alert severity="error">{error}</Alert>}

        <TextField
          label="Username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoFocus
          fullWidth
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          disabled={submitting}
        />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          fullWidth
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={submitting}
        />
        <Button
          type="submit"
          variant="contained"
          size="large"
          disabled={!username || !password || submitting}
          startIcon={submitting ? <CircularProgress size={16} color="inherit" /> : undefined}
        >
          Sign in
        </Button>
      </Paper>
    </Box>
  );
}
