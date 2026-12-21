import CssBaseline from "@mui/material/CssBaseline";
import { ThemeProvider } from "@mui/material/styles";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { theme } from "./theme";

/**
 * Puts a page on screen with our theme.
 */
export function renderPage(page: ReactNode): void {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {page}
      </ThemeProvider>
    </StrictMode>,
  );
}
