import AddIcon from "@mui/icons-material/Add";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Link from "@mui/material/Link";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import { useJobs } from "../../hooks/useJobs";
import type { JobDetails } from "../../../../api/protocol.ts";
import { ActionDialog } from "#shared/ActionDialog.tsx";
import { JobCard } from "./JobCard";
import { JobDialog } from "./JobDialog";

/**
 * Which dialog is open, and for which job. A null job in "edit" means a new one.
 */
type OpenDialog = { kind: "edit"; job: JobDetails | null } | { kind: "send" | "delete"; job: JobDetails };

/**
 * The texts home-ai sends on a schedule. Only admins get this tab.
 */
export function JobsView({ tabIsShowing }: { tabIsShowing: boolean }) {
  const { data, error, saveJob, deleteJob, sendJobNow } = useJobs(tabIsShowing);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const closeDialog = () => setDialog(null);
  const canText = data !== undefined && data.people.length > 0;

  return (
    <Box sx={{ height: "100%", overflowY: "auto", padding: 2 }}>
      <Box sx={{ maxWidth: 760, marginX: "auto", display: "flex", flexDirection: "column", gap: 2 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 2 }}>
          <Typography color="text.secondary" sx={{ flex: 1 }}>
            Texts that home-ai writes and sends for you. You can also ask the AI to change them.
          </Typography>
          <Button
            variant="outlined"
            startIcon={<AddIcon />}
            disabled={!canText}
            onClick={() => setDialog({ kind: "edit", job: null })}
            sx={{ flex: "none" }}
          >
            Add job
          </Button>
        </Box>
        {error && <Alert severity="error">{error.message}</Alert>}
        {data && !canText && (
          <Alert severity="info">
            Nobody is set up to get texts yet. On the <Link href="/admin">People page</Link>, edit someone and add their
            phone number.
          </Alert>
        )}
        {data && canText && data.jobs.length === 0 && (
          <Typography color="text.secondary">No jobs yet. Add one here, or ask the AI for one.</Typography>
        )}
        {data?.jobs.map((job) => (
          <JobCard
            key={job.name}
            job={job}
            canText={canText}
            onEdit={() => setDialog({ kind: "edit", job })}
            onSend={() => setDialog({ kind: "send", job })}
            onDelete={() => setDialog({ kind: "delete", job })}
          />
        ))}
      </Box>

      {dialog?.kind === "edit" && data && (
        <JobDialog job={dialog.job} people={data.people} onSave={saveJob} onClose={closeDialog} />
      )}
      {dialog?.kind === "send" && (
        <ActionDialog
          title="Text this now?"
          confirmLabel="Send"
          onClose={closeDialog}
          onConfirm={async () => {
            await sendJobNow(dialog.job.name);
            closeDialog();
          }}
        >
          <Typography>
            "{dialog.job.name}" goes to {dialog.job.sendTo.join(" and ")} in the next minute or two. The schedule stays
            the same.
          </Typography>
        </ActionDialog>
      )}
      {dialog?.kind === "delete" && (
        <ActionDialog
          title="Delete this job?"
          confirmLabel="Delete"
          isDangerous
          onClose={closeDialog}
          onConfirm={async () => {
            await deleteJob(dialog.job.name);
            closeDialog();
          }}
        >
          <Typography>"{dialog.job.name}" won't go out anymore. This can't be undone.</Typography>
        </ActionDialog>
      )}
    </Box>
  );
}
