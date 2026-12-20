import Box from "@mui/material/Box";
import CircularProgress from "@mui/material/CircularProgress";
import { useElapsed } from "../../hooks/useElapsed";

/** "◌ thinking… 4s", shown while the agent works. */
export function ThinkingIndicator() {
  const seconds = useElapsed();
  return (
    <Box sx={{ color: "text.secondary", mt: 1, display: "flex", alignItems: "center", gap: 1 }}>
      <CircularProgress size={12} color="inherit" />
      thinking… {seconds}s
    </Box>
  );
}
