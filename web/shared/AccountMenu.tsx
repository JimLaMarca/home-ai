import AccountCircleIcon from "@mui/icons-material/AccountCircle";
import CalendarMonthIcon from "@mui/icons-material/CalendarMonth";
import DevicesIcon from "@mui/icons-material/Devices";
import FingerprintIcon from "@mui/icons-material/Fingerprint";
import LogoutIcon from "@mui/icons-material/Logout";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import { getPasskeyName } from "./passkey-name";

/**
 * The signed-in user, and what they can do from the menu.
 */
export type Account = {
  user: string;
  admin: boolean;
  onLogout: () => void;
  onLogoutEverywhere: () => void;
};

/**
 * Who's signed in, with the sign-out options. Shows the name on wider screens, just the icon on
 * phones.
 */
export function AccountMenu({ account }: { account: Account }) {
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const closeMenu = () => setMenuAnchor(null);

  const signOut = () => {
    closeMenu();
    account.onLogout();
  };
  const signOutEverywhere = () => {
    closeMenu();
    account.onLogoutEverywhere();
  };

  return (
    <>
      <Button
        size="small"
        color="inherit"
        onClick={(event) => setMenuAnchor(event.currentTarget)}
        aria-label={`Account: ${account.user}`}
        startIcon={<AccountCircleIcon />}
        sx={{ minWidth: 0, flex: "none", "& .MuiButton-startIcon": { marginRight: { xs: 0, sm: 1 } } }}
      >
        <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
          {account.user}
        </Box>
      </Button>

      <Menu
        anchorEl={menuAnchor}
        open={menuAnchor !== null}
        onClose={closeMenu}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
      >
        <Box sx={{ paddingX: 2, paddingY: 1 }}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {account.user}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {account.admin ? "Admin · sees everyone's logs" : "Signed in"}
          </Typography>
        </Box>
        <Divider />
        <MenuItem component="a" href="/#my-calendar" onClick={closeMenu}>
          <ListItemIcon>
            <CalendarMonthIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>My calendar</ListItemText>
        </MenuItem>
        <MenuItem component="a" href="/#my-passkeys" onClick={closeMenu}>
          <ListItemIcon>
            <FingerprintIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Sign in with {getPasskeyName()}</ListItemText>
        </MenuItem>
        <MenuItem onClick={signOut}>
          <ListItemIcon>
            <LogoutIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Sign out</ListItemText>
        </MenuItem>
        <MenuItem onClick={signOutEverywhere}>
          <ListItemIcon>
            <DevicesIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText primary="Sign out everywhere" secondary="Every device signed in as you" />
        </MenuItem>
      </Menu>
    </>
  );
}
