import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import type { ReactNode } from "react";
import type { Account } from "./AccountMenu";
import { useAccount } from "./useAccount";

/**
 * Shows a page only once we know who's signed in: a spinner while checking, then the page. If
 * nobody is signed in, the browser goes to the login page instead.
 */
export function AccountGate({ children }: { children: (account: Account | null) => ReactNode }) {
  const { state, retry } = useAccount();
  if (state.phase === "ready") return children(state.account);

  return (
    <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 2 }}>
      {state.phase === "checking" ? (
        <CircularProgress />
      ) : (
        <Alert
          severity="error"
          action={
            <Button color="inherit" onClick={() => void retry()}>
              Retry
            </Button>
          }
        >
          Can't reach the server: {state.message}
        </Alert>
      )}
    </Box>
  );
}
