import Box from "@mui/material/Box";
import LinearProgress from "@mui/material/LinearProgress";
import Typography from "@mui/material/Typography";

type StatusMeterProps = {
  label: string;
  percent: number;
  /**
   * the reading in words, like "12.2 GB of 32.0 GB"
   */
  detail: string;
  isWarning: boolean;
};

export function StatusMeter({ label, percent, detail, isWarning }: StatusMeterProps) {
  return (
    <Box>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {label}
      </Typography>
      <LinearProgress
        variant="determinate"
        value={Math.min(100, Math.max(0, percent))}
        color={isWarning ? "warning" : "primary"}
        aria-label={`${label}: ${detail}`}
        sx={{ height: 6, borderRadius: 3, marginY: 0.75 }}
      />
      <Typography variant="body2" color="text.secondary">
        {detail}
      </Typography>
    </Box>
  );
}
