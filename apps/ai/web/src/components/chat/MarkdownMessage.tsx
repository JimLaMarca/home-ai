import Box from "@mui/material/Box";
import { useMemo } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { AnswerLink } from "./AnswerLink";

/**
 * Shows the model's reply as formatted Markdown: bold, lists, headings, tables, code.
 *
 * Safe by default: react-markdown never renders raw HTML from the text. Images are turned off
 * too, since the model might repeat an image link from a web page, and loading it would tell
 * that site you're here.
 *
 * @param text the model's reply, in Markdown
 * @param safeLinks the full addresses that may be clickable. Any other link shows as plain text.
 */
export function MarkdownMessage({ text, safeLinks }: { text: string; safeLinks: string[] }) {
  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) => (
        <AnswerLink href={href} safeLinks={safeLinks}>
          {children}
        </AnswerLink>
      ),
    }),
    [safeLinks],
  );
  return (
    <Box
      sx={{
        whiteSpace: "normal", // the transcript is pre-wrap for the terminal look; Markdown wraps on its own
        "& > :first-child": { marginTop: 0 },
        "& > :last-child": { marginBottom: 0 },
        "& p, & ul, & ol, & pre, & table, & blockquote": { marginY: 1 },
        "& ul, & ol": { paddingLeft: "3ch" },
        "& li > p": { marginY: 0 },
        "& h1, & h2, & h3, & h4": {
          fontSize: "inherit",
          fontWeight: 700,
          color: "secondary.main",
          marginTop: 1.5,
          marginBottom: 0.5,
        },
        "& strong": { color: "text.primary", fontWeight: 700 },
        "& a": { color: "secondary.main" },
        "& code": { backgroundColor: "background.paper", borderRadius: 0.5, paddingX: 0.5 },
        "& pre": { backgroundColor: "background.paper", borderRadius: 1, padding: 1.5, overflowX: "auto" },
        "& pre code": { padding: 0, backgroundColor: "transparent" },
        "& blockquote": {
          borderLeft: 2,
          borderColor: "divider",
          paddingLeft: 1.5,
          marginLeft: 0,
          color: "text.secondary",
        },
        "& hr": { border: 0, borderTop: 1, borderColor: "divider", marginY: 1.5 },
        "& table": { borderCollapse: "collapse", display: "block", overflowX: "auto" },
        "& th, & td": { border: 1, borderColor: "divider", paddingX: 1, paddingY: 0.5, textAlign: "left" },
        "& th": { color: "secondary.main" },
      }}
    >
      <Markdown remarkPlugins={[remarkGfm]} components={components} disallowedElements={["img"]} unwrapDisallowed>
        {text}
      </Markdown>
    </Box>
  );
}
