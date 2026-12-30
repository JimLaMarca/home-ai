import Box from "@mui/material/Box";
import { useState } from "react";
import type { ServiceStatus } from "../../../src/http/protocol.ts";
import { AppStatusRow } from "./AppStatusRow";
import { LogDialog } from "./LogDialog";

/**
 * Every app on this computer that home-ai knows about, and whether it's running.
 */
export function AppStatusList({ apps }: { apps: ServiceStatus[] }) {
  const [openLog, setOpenLog] = useState<string | null>(null);
  return (
    <>
      <Box
        component="ul"
        sx={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(280px, 100%), 1fr))",
          columnGap: 5,
          listStyle: "none",
          marginY: 2,
          padding: 0,
        }}
      >
        {apps.map((app) => (
          <AppStatusRow key={app.name} app={app} onShowLog={() => setOpenLog(app.name)} />
        ))}
      </Box>
      {openLog && <LogDialog appName={openLog} onClose={() => setOpenLog(null)} />}
    </>
  );
}
