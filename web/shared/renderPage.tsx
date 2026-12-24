import CssBaseline from "@mui/material/CssBaseline";
import { ThemeProvider } from "@mui/material/styles";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { theme } from "./theme";

/**
 * Keeps what the pages load. A failed request shows its message right away instead of trying again first.
 */
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

/**
 * Puts a page on screen with our theme.
 */
export function renderPage(page: ReactNode): void {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <QueryClientProvider client={queryClient}>{page}</QueryClientProvider>
      </ThemeProvider>
    </StrictMode>,
  );
}
