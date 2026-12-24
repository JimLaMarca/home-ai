import PeopleIcon from "@mui/icons-material/People";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { useEffect, useState } from "react";
import type { Me } from "../../src/http/protocol.ts";
import { AccountMenu, type Account } from "../shared/AccountMenu";
import { requestJson } from "../shared/request";
import { useOpenedByLink } from "./my-calendar/useOpenedByLink";
import { MyCalendarDialog } from "./my-calendar/MyCalendarDialog";
import { AppTileCard } from "./AppTileCard";
import { ServerStatusPanel } from "./ServerStatusPanel";

/**
 * The home page: a tile for each app you can open, and how the server is doing if you're an admin.
 *
 * account is null when login is off (local only, no accounts), so there's no account menu.
 */
export function HomePage({ account }: { account: Account | null }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const calendarDialog = useOpenedByLink("#my-calendar");

  useEffect(() => {
    requestJson<Me>("/api/me")
      .then(setMe)
      .catch((requestError: Error) => setError(requestError.message));
  }, []);

  return (
    <Box sx={{ maxWidth: 800, marginX: "auto", padding: { xs: 2, sm: 4 } }}>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
        <Typography component="h1" variant="h5" sx={{ fontWeight: 600 }}>
          Home
        </Typography>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          {account?.admin && (
            <Button size="small" color="inherit" href="/admin" startIcon={<PeopleIcon />}>
              People
            </Button>
          )}
          {account && <AccountMenu account={account} />}
        </Box>
      </Box>

      {error && <Alert severity="error">Can't load your apps: {error}</Alert>}
      {me?.apps.length === 0 && (
        <Alert severity="info">Your account can't open any apps yet. Ask whoever runs this server.</Alert>
      )}
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 2 }}>
        {me?.apps.map((app) => (
          <AppTileCard key={app.id} app={app} />
        ))}
      </Box>
      {me?.admin && <ServerStatusPanel />}
      {account && calendarDialog.isOpen && <MyCalendarDialog onClose={calendarDialog.close} />}
    </Box>
  );
}
