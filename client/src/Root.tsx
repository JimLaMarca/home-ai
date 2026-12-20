import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import { App } from "./App";
import { LoginPage } from "./components/LoginPage";
import { useAuth } from "./hooks/useAuth";

/**
 * Picks what to show: a spinner while checking, the login page, or the app. The app (and
 * everything that calls the API) only mounts once you're signed in.
 */
export function Root() {
  const { state, login, logout, logoutEverywhere, retry } = useAuth();

  switch (state.phase) {
    case "checking":
      return (
        <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center" }}>
          <CircularProgress />
        </Box>
      );

    case "error": {
      const retryButton = (
        <Button color="inherit" onClick={() => void retry()}>
          Retry
        </Button>
      );
      return (
        <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 2 }}>
          <Alert severity="error" action={retryButton}>
            Can't reach the server: {state.message}
          </Alert>
        </Box>
      );
    }

    case "login":
      return <LoginPage onLogin={login} notice={state.notice} />;

    case "ready": {
      const { signedInUser } = state;
      const account = signedInUser && { ...signedInUser, onLogout: logout, onLogoutEverywhere: logoutEverywhere };
      return <App account={account} />;
    }
  }
}
