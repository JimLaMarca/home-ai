import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Typography from "@mui/material/Typography";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { homeApi } from "#shared/home-client.ts";
import { readSignedInReply } from "#shared/request.ts";

const REFRESH_MS = 10_000;

/**
 * The newest lines an app wrote in its log. New ones show up by themselves.
 */
export function LogDialog({ appName, onClose }: { appName: string; onClose: () => void }) {
  const { data: log, error } = useQuery({
    queryKey: ["server-log", appName],
    queryFn: () => readSignedInReply(homeApi["server-logs"][":name"].$get({ param: { name: appName } })),
    refetchInterval: REFRESH_MS,
  });
  const newestLine = useRef<HTMLDivElement>(null);
  const changedAt = log?.changedAt;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only new lines should move the page, not every refresh
  useEffect(() => {
    newestLine.current?.scrollIntoView();
  }, [changedAt]);

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>{appName}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error">{error.message}</Alert>}
        {!log && !error && <Typography color="text.secondary">Getting the log…</Typography>}
        {log?.lines.length === 0 && <Typography color="text.secondary">There's nothing in it yet.</Typography>}
        {log && log.lines.length > 0 && (
          <Box
            component="pre"
            sx={{ margin: 0, fontSize: 13, lineHeight: 1.6, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
          >
            {log.lines.join("\n")}
          </Box>
        )}
        <div ref={newestLine} />
      </DialogContent>
      <DialogActions sx={{ justifyContent: "space-between", paddingLeft: 3 }}>
        <Typography variant="body2" color="text.secondary">
          {changedAt && `Newest line: ${new Date(changedAt).toLocaleString()}`}
        </Typography>
        <Button color="inherit" onClick={onClose}>
          Done
        </Button>
      </DialogActions>
    </Dialog>
  );
}
