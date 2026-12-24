import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import EditIcon from "@mui/icons-material/EditOutlined";
import SendIcon from "@mui/icons-material/SendOutlined";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import type { JobDetails } from "../../../../api/protocol.ts";
import { describeSchedule } from "./schedule";

type JobCardProps = {
  job: JobDetails;
  /**
   * false when nobody is set up to get texts, so there's no point in sending
   */
  canText: boolean;
  onEdit: () => void;
  onSend: () => void;
  onDelete: () => void;
};

/**
 * One job: when it goes out, who gets it, its instructions, and what you can do with it.
 */
export function JobCard({ job, canText, onEdit, onSend, onDelete }: JobCardProps) {
  return (
    <Paper variant="outlined" sx={{ padding: 2, display: "flex", flexDirection: "column", gap: 1.5 }}>
      <Box>
        <Typography variant="h6" component="h2">
          {job.name}
        </Typography>
        <Typography>
          {describeSchedule(job)}, to {job.sendTo.join(" and ")}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {job.nextSendAt && `Next: ${formatMoment(job.nextSendAt)}`}
          {job.nextSendAt && " · "}
          {job.lastSentAt ? `Last sent: ${formatMoment(job.lastSentAt)}` : "Not sent yet"}
        </Typography>
      </Box>

      <Typography sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{job.instructions}</Typography>
      <NextTimeOnly notes={job.nextTimeOnly} />

      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
        <Button size="small" variant="outlined" startIcon={<EditIcon />} onClick={onEdit}>
          Edit
        </Button>
        <Button size="small" variant="outlined" startIcon={<SendIcon />} onClick={onSend} disabled={!canText}>
          Send now
        </Button>
        <Button
          size="small"
          color="error"
          startIcon={<DeleteOutlineIcon />}
          onClick={onDelete}
          sx={{ marginLeft: "auto" }}
        >
          Delete
        </Button>
      </Box>
    </Paper>
  );
}

function NextTimeOnly({ notes }: { notes: string[] }) {
  if (notes.length === 0) return null;
  return (
    <Box>
      <Typography variant="body2" color="text.secondary">
        Next time only
      </Typography>
      <Box component="ul" sx={{ margin: 0, paddingLeft: 2.5, overflowWrap: "anywhere" }}>
        {notes.map((note, index) => (
          <li key={index}>{note}</li>
        ))}
      </Box>
    </Box>
  );
}

/**
 * Writes a moment like "Mon, Dec 28, 7:00 AM".
 */
function formatMoment(milliseconds: number): string {
  return new Date(milliseconds).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
