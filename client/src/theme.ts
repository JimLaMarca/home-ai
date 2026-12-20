// One place for the look of the app. Components use theme values (palette, spacing, fonts)
// rather than hard-coded colors, so restyling later means editing this file.

import { createTheme } from "@mui/material/styles";

export const monoFont = 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';

export const theme = createTheme({
  palette: {
    mode: "dark",
    primary: { main: "#7ee787" }, // terminal green
    secondary: { main: "#79c0ff" }, // blue
    error: { main: "#ff7b72" },
    warning: { main: "#e3b341" },
    success: { main: "#7ee787" },
    background: { default: "#0d1117", paper: "#161b22" },
    divider: "#262c36",
    text: { primary: "#d6dbe1", secondary: "#7d8590" },
  },
  shape: { borderRadius: 6 },
  typography: {
    fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    fontSize: 14,
  },
  components: {
    MuiAppBar: { defaultProps: { elevation: 0, color: "default" } },
    MuiTab: { styleOverrides: { root: { textTransform: "none", minHeight: 48, minWidth: 64, paddingInline: 12 } } },
    MuiButton: { styleOverrides: { root: { textTransform: "none" } } },
  },
});
