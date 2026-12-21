import TerminalIcon from "@mui/icons-material/Terminal";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";

/**
 * The app's icon and name. The name hides on phones to make room for the tabs.
 */
export function Brand() {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, color: "primary.main", flex: "none" }}>
      <TerminalIcon fontSize="small" />
      <Typography sx={{ fontWeight: 600, whiteSpace: "nowrap", display: { xs: "none", sm: "block" } }}>
        home-ai
      </Typography>
    </Box>
  );
}
