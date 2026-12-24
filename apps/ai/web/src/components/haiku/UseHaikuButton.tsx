import CloudOutlinedIcon from "@mui/icons-material/CloudOutlined";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";

type UseHaikuButtonProps = {
  onClick: () => void;
  disabled: boolean;
};

/**
 * Opens the Haiku window. Like New chat, it's just the icon on phones.
 */
export function UseHaikuButton({ onClick, disabled }: UseHaikuButtonProps) {
  return (
    <Tooltip title="Start a new chat with Claude Haiku. It doesn't run on this computer.">
      {/* The span lets the tooltip work while the button is disabled. */}
      <span>
        <Button
          size="small"
          color="inherit"
          startIcon={<CloudOutlinedIcon />}
          onClick={onClick}
          disabled={disabled}
          sx={{ display: { xs: "none", sm: "inline-flex" }, whiteSpace: "nowrap" }}
        >
          Use Haiku
        </Button>
        <IconButton
          size="small"
          aria-label="Use Haiku"
          onClick={onClick}
          disabled={disabled}
          sx={{ display: { xs: "inline-flex", sm: "none" } }}
        >
          <CloudOutlinedIcon fontSize="small" />
        </IconButton>
      </span>
    </Tooltip>
  );
}
