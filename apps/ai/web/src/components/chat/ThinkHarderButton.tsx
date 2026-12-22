import PsychologyIcon from "@mui/icons-material/Psychology";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Tooltip from "@mui/material/Tooltip";

type ThinkHarderButtonProps = {
  selected: boolean;
  onToggle: () => void;
};

/**
 * Turns on reasoning for the next message. On a phone it's just the icon, so there's room to type.
 */
export function ThinkHarderButton({ selected, onToggle }: ThinkHarderButtonProps) {
  return (
    <Tooltip title="Slower, but better for hard questions. Only for your next message.">
      <Button
        size="small"
        variant={selected ? "contained" : "text"}
        color={selected ? "primary" : "inherit"}
        aria-label="Think harder"
        aria-pressed={selected}
        onClick={onToggle}
        sx={{ flexShrink: 0, minWidth: 0, gap: 0.75, color: selected ? undefined : "text.secondary" }}
      >
        <PsychologyIcon fontSize="small" />
        <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>
          Think harder
        </Box>
      </Button>
    </Tooltip>
  );
}
