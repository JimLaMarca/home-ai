import Box from "@mui/material/Box";
import type { ReactNode } from "react";

type AnswerLinkProps = {
  href: string | undefined;
  safeLinks: string[];
  children: ReactNode;
};

/**
 * A link in the model's answer. It's only clickable if you typed it or a tool returned it: hidden text on a page
 * could get the model to write a link with your data in it, and one click would send it.
 *
 * It opens in a new tab, so following one doesn't leave the chat.
 */
export function AnswerLink({ href = "", safeLinks, children }: AnswerLinkProps) {
  const url = URL.parse(href);
  const shownText = typeof children === "string" ? children : "";
  if (!url || !safeLinks.includes(url.href)) {
    return (
      <span>
        {children}
        {href && !shownText.includes(href) && ` (${href})`}
      </span>
    );
  }
  return (
    <>
      <a href={url.href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
      {!shownText.includes(url.hostname) && (
        <Box component="span" sx={{ color: "text.secondary" }}>
          {" "}
          ({url.hostname})
        </Box>
      )}
    </>
  );
}
