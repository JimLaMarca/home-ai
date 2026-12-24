import DeleteIcon from "@mui/icons-material/Delete";
import FingerprintIcon from "@mui/icons-material/Fingerprint";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemText from "@mui/material/ListItemText";
import Typography from "@mui/material/Typography";
import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import type { MyPasskeys } from "../../../src/http/protocol.ts";
import { homeApi } from "#shared/home-client.ts";
import { getPasskeyName } from "#shared/passkey-name.ts";
import { goToLogin } from "#shared/request.ts";
import { formatDay } from "../admin/format-day";
import { useMyPasskeys } from "./useMyPasskeys";

export const MY_PASSKEYS_HASH = "#my-passkeys";

async function signInAgain(): Promise<void> {
  await homeApi.logout.$post().catch(() => {}); // we go to the login page either way
  goToLogin(`/${MY_PASSKEYS_HASH}`);
}

/**
 * The button that adds this device, or why it can't right now.
 */
function AddThisDevice({ mine, onAdd, isWorking }: { mine: MyPasskeys; onAdd: () => void; isWorking: boolean }) {
  if (mine.address)
    return (
      <Alert severity="info">
        To set this up, open home at <a href={`${mine.address}/${MY_PASSKEYS_HASH}`}>{mine.address}</a>.
      </Alert>
    );
  if (!browserSupportsWebAuthn()) return <Alert severity="info">This browser can't do that. Try another one.</Alert>;
  if (!mine.signedInRecently)
    return (
      <Alert
        severity="info"
        action={
          <Button color="inherit" size="small" onClick={() => void signInAgain()}>
            Sign in
          </Button>
        }
      >
        To add this device, sign in again first, so we know it's you.
      </Alert>
    );
  return (
    <Button
      variant={mine.passkeys.length > 0 ? "outlined" : "contained"}
      startIcon={<FingerprintIcon />}
      onClick={onAdd}
      disabled={isWorking}
    >
      {mine.passkeys.length > 0 ? "Add this device" : `Set up ${getPasskeyName()}`}
    </Button>
  );
}

/**
 * Where you set up Face ID for signing in, and remove devices you don't use anymore.
 */
export function MyPasskeysDialog({ onClose }: { onClose: () => void }) {
  const { mine, error, isWorking, add, remove } = useMyPasskeys();

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Sign in with {getPasskeyName()}</DialogTitle>
      <DialogContent sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
        {error && <Alert severity="error">{error.message}</Alert>}
        <Typography variant="body2" color="text.secondary">
          No password to type. It also works on your other devices, if they share your saved passwords.
        </Typography>
        {mine && mine.passkeys.length > 0 && (
          <List disablePadding>
            {mine.passkeys.map(({ id, name, createdAt }) => (
              <ListItem
                key={id}
                disableGutters
                divider
                secondaryAction={
                  <IconButton
                    edge="end"
                    aria-label={`Remove ${name}`}
                    onClick={() => remove.mutate(id)}
                    disabled={isWorking}
                  >
                    <DeleteIcon />
                  </IconButton>
                }
              >
                <ListItemText primary={name} secondary={`Added ${formatDay(createdAt)}`} />
              </ListItem>
            ))}
          </List>
        )}
        {mine && <AddThisDevice mine={mine} onAdd={() => add.mutate()} isWorking={isWorking} />}
      </DialogContent>
      <DialogActions>
        <Button color="inherit" onClick={onClose}>
          Done
        </Button>
      </DialogActions>
    </Dialog>
  );
}
