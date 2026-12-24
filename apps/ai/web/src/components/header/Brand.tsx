import TerminalIcon from "@mui/icons-material/Terminal";
import Link from "@mui/material/Link";
import Typography from "@mui/material/Typography";

/**
 * The app's icon and name, linking back to the home page. The name hides on phones to make room for the tabs.
 */
export function Brand() {
  return (
    <Link
      href="/"
      underline="none"
      aria-label="Home page"
      sx={{ display: "flex", alignItems: "center", gap: 1, flex: "none" }}
    >
      <TerminalIcon fontSize="small" />
      <Typography sx={{ fontWeight: 600, whiteSpace: "nowrap", display: { xs: "none", sm: "block" } }}>
        home-ai
      </Typography>
    </Link>
  );
}
