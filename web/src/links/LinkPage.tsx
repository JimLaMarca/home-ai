import HomeIcon from "@mui/icons-material/Home";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import { useEffect, useState, type ReactNode } from "react";
import type { AuthStatus } from "../../../src/http/protocol.ts";
import { requestJson } from "../../shared/request";

/**
 * The secret from the link that opened this page.
 */
export const linkToken = window.location.hash.slice(1);

type LinkPageProps<Details> = {
  title: string;
  /**
   * asks the server what the link is for; throws the server's message if it doesn't work anymore
   */
  checkLink: () => Promise<Details>;
  /**
   * @param signedInAs who this browser is signed in as already, if anyone
   */
  children: (details: Details, signedInAs: string | null) => ReactNode;
};

/**
 * The page a link from an admin opens. It checks the link first, so nobody fills in a form for
 * nothing.
 */
export function LinkPage<Details>({ title, checkLink, children }: LinkPageProps<Details>) {
  const [details, setDetails] = useState<Details | null>(null);
  const [signedInAs, setSignedInAs] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    checkLink()
      .then(setDetails)
      .catch((requestError: Error) => setError(requestError.message));
    requestJson<AuthStatus>("/api/auth")
      .then((status) => setSignedInAs(status.user))
      .catch(() => {}); // only used for a warning
  }, [checkLink]);

  return (
    <Box sx={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 2 }}>
      <Paper
        variant="outlined"
        sx={{ width: "100%", maxWidth: 380, padding: 4, display: "flex", flexDirection: "column", gap: 2.5 }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, color: "primary.main" }}>
          <HomeIcon />
          <Typography component="h1" variant="h6" sx={{ fontWeight: 600 }}>
            {title}
          </Typography>
        </Box>
        {error && <Alert severity="error">{error}</Alert>}
        {!details && !error && <CircularProgress sx={{ marginX: "auto" }} />}
        {details && children(details, signedInAs)}
      </Paper>
    </Box>
  );
}
