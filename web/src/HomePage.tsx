import PeopleIcon from "@mui/icons-material/People";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { useQuery } from "@tanstack/react-query";
import { AccountMenu, type Account } from "#shared/AccountMenu.tsx";
import { homeApi } from "#shared/home-client.ts";
import { readSignedInReply } from "#shared/request.ts";
import { useOpenedByLink } from "./my-calendar/useOpenedByLink";
import { MyCalendarDialog } from "./my-calendar/MyCalendarDialog";
import { MY_PASSKEYS_HASH, MyPasskeysDialog } from "./passkeys/MyPasskeysDialog";
import { AppTileCard } from "./AppTileCard";
import { ServerStatusPanel } from "./ServerStatusPanel";

/**
 * The home page: a tile for each app you can open, and how the server is doing if you're an admin.
 *
 * account is null when login is off (local only, no accounts), so there's no account menu.
 */
export function HomePage({ account }: { account: Account | null }) {
  const { data: me, error } = useQuery({
    queryKey: ["me"],
    queryFn: () => readSignedInReply(homeApi.me.$get()),
  });
  const calendarDialog = useOpenedByLink("#my-calendar");
  const passkeysDialog = useOpenedByLink(MY_PASSKEYS_HASH);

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

      {error && <Alert severity="error">Can't load your apps: {error.message}</Alert>}
      {me?.apps.length === 0 && (
        <Alert severity="info">Your account can't open any apps yet. Ask whoever runs this server.</Alert>
      )}
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 2 }}>
        {me?.apps.map((app) => (
          <AppTileCard key={app.id} app={app} />
        ))}
      </Box>
      {me?.admin && <ServerStatusPanel />}
      {account && passkeysDialog.isOpen && <MyPasskeysDialog onClose={passkeysDialog.close} />}
      {account && calendarDialog.isOpen && <MyCalendarDialog onClose={calendarDialog.close} />}
    </Box>
  );
}
