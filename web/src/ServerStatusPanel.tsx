import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Card from "@mui/material/Card";
import CardContent from "@mui/material/CardContent";
import Typography from "@mui/material/Typography";
import { useQuery } from "@tanstack/react-query";
import type { ServerStatus } from "../../src/http/protocol.ts";
import { describeBackups, formatDisk, formatMemory, formatUptime } from "../../src/server-status/format.ts";
import { homeApi } from "#shared/home-client.ts";
import { readSignedInReply } from "#shared/request.ts";
import { StatusMeter } from "./StatusMeter";

const REFRESH_MS = 30_000;
const PRESSURE_NOTES = { normal: "", high: ", getting tight", critical: ", nearly full" };

/**
 * The bars for CPU, memory, disk and battery. A reading the server couldn't take is left out.
 */
function StatusMeters({ status }: { status: ServerStatus }) {
  const { cpu, memory, disk, battery } = status;
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 3 }}>
      <StatusMeter
        label="CPU"
        percent={cpu.busyPercent}
        detail={`${cpu.busyPercent}% busy`}
        isWarning={cpu.load15MinPercent > 100}
      />
      {memory && (
        <StatusMeter
          label="Memory"
          percent={(memory.usedBytes / memory.totalBytes) * 100}
          detail={`${formatMemory(memory.usedBytes)} of ${formatMemory(memory.totalBytes)}${PRESSURE_NOTES[memory.pressure]}`}
          isWarning={memory.pressure !== "normal"}
        />
      )}
      {disk && (
        <StatusMeter
          label="Disk"
          percent={(1 - disk.freeBytes / disk.totalBytes) * 100}
          detail={`${formatDisk(disk.freeBytes)} free`}
          isWarning={status.problems.some((problem) => problem.about === "disk")}
        />
      )}
      {battery && (
        <StatusMeter
          label="Battery"
          percent={battery.percent}
          detail={`${battery.percent}%, ${battery.pluggedIn ? "plugged in" : "not plugged in"}`}
          isWarning={!battery.pluggedIn}
        />
      )}
    </Box>
  );
}

function describeServices(status: ServerStatus): string {
  const services = status.services.map((service) => {
    const memoryNote = service.memoryBytes ? ` (${formatMemory(service.memoryBytes)})` : "";
    return `${service.name} ${service.running ? `running${memoryNote}` : "not running"}`;
  });
  const models = status.loadedModels.map((model) => `${model} loaded`);
  const uptimes = [
    `home-ai up for ${formatUptime(status.homeUptimeSec)}`,
    `Mac up for ${formatUptime(status.macUptimeSec)}`,
  ];
  return [...services, ...models, ...describeBackups(status.backups), ...uptimes].join(" · ");
}

/**
 * How the server is doing. Only for admins; the server refuses everyone else too.
 */
export function ServerStatusPanel() {
  // This pauses while the page is in the background.
  const { data: status, error } = useQuery({
    queryKey: ["server-status"],
    queryFn: () => readSignedInReply(homeApi["server-status"].$get()),
    refetchInterval: REFRESH_MS,
  });
  return (
    <Box component="section" sx={{ marginTop: 4 }}>
      <Typography component="h2" variant="subtitle2" color="text.secondary" sx={{ marginBottom: 1 }}>
        Server
      </Typography>
      {error && (
        <Alert severity="error" sx={{ marginBottom: 1 }}>
          Can't check the server: {error.message}
        </Alert>
      )}
      {status?.problems.map((problem) => (
        <Alert key={problem.message} severity="warning" sx={{ marginBottom: 1 }}>
          {problem.message}
        </Alert>
      ))}
      {!error && (
        <Card variant="outlined">
          <CardContent sx={{ minHeight: 110 }}>
            {status ? <StatusMeters status={status} /> : <Typography color="text.secondary">Checking…</Typography>}
            {status && (
              <Typography variant="body2" color="text.secondary" sx={{ marginTop: 2 }}>
                {describeServices(status)}
              </Typography>
            )}
          </CardContent>
        </Card>
      )}
    </Box>
  );
}
