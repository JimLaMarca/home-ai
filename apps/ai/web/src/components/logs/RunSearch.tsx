import SearchIcon from "@mui/icons-material/Search";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";

type RunSearchProps = {
  value: string;
  onChange: (value: string) => void;
};

/**
 * The box above the run list where admins filter runs by username.
 */
export function RunSearch({ value, onChange }: RunSearchProps) {
  return (
    <TextField
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder="Search users"
      size="small"
      fullWidth
      slotProps={{
        htmlInput: { "aria-label": "Search runs by user" },
        input: {
          startAdornment: (
            <InputAdornment position="start">
              <SearchIcon fontSize="small" />
            </InputAdornment>
          ),
        },
      }}
    />
  );
}
