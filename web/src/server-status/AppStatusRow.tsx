import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import type { ServiceStatus } from "../../../src/http/protocol.ts";
import { formatMemory } from "../../../src/server-status/format.ts";

type AppStatusRowProps = {
  app: ServiceStatus;
  onShowLog: () => void;
};

/**
 * One app on this computer: whether it's running, and a button for its log if there is one.
 */
export function AppStatusRow({ app: { name, running, memoryBytes, hasLog }, onShowLog }: AppStatusRowProps) {
  return (
    <Box component="li" sx={{ display: "flex", alignItems: "center", gap: 1.5, minHeight: 36 }}>
      <Box
        aria-hidden
        sx={{
          width: 10,
          height: 10,
          flexShrink: 0,
          borderRadius: "50%",
          backgroundColor: running ? "success.main" : "error.main",
        }}
      />
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {name}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ flexGrow: 1 }}>
        {running ? "Running" : "Not running"}
        {running && memoryBytes ? `, ${formatMemory(memoryBytes)}` : ""}
      </Typography>
      {hasLog && (
        <Button size="small" onClick={onShowLog} aria-label={`Log of ${name}`}>
          Log
        </Button>
      )}
    </Box>
  );
}
