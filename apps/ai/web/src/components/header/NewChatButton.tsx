import AddIcon from "@mui/icons-material/Add";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";

type NewChatButtonProps = {
  onClick: () => void;
  disabled: boolean;
};

/**
 * Starts a fresh conversation with a new log file. A full button on wider screens, just the icon on
 * phones.
 */
export function NewChatButton({ onClick, disabled }: NewChatButtonProps) {
  return (
    <Tooltip title="Start a new run: fresh conversation and a new log file (/new)">
      {/* The span lets the tooltip work while the button is disabled. */}
      <span>
        <Button
          size="small"
          variant="outlined"
          startIcon={<AddIcon />}
          onClick={onClick}
          disabled={disabled}
          sx={{ display: { xs: "none", sm: "inline-flex" }, whiteSpace: "nowrap" }}
        >
          New chat
        </Button>
        <IconButton
          size="small"
          aria-label="New chat"
          onClick={onClick}
          disabled={disabled}
          sx={{ display: { xs: "inline-flex", sm: "none" }, border: 1, borderColor: "divider" }}
        >
          <AddIcon fontSize="small" />
        </IconButton>
      </span>
    </Tooltip>
  );
}
