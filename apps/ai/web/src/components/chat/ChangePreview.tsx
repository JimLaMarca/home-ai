import Box from "@mui/material/Box";

/**
 * Exactly what a change would do, line by line: old lines ("- ") in red and new ones ("+ ") in green.
 */
export function ChangePreview({ text }: { text: string }) {
  return (
    <Box sx={{ marginTop: 1, maxHeight: 420, overflowY: "auto" }}>
      {text.split("\n").map((line, index) => (
        <Box
          key={index}
          sx={{
            color: getLineColor(line),
            minHeight: "0.8em",
            paddingLeft: "2ch",
            textIndent: "-2ch",
            overflowWrap: "anywhere",
          }}
        >
          {line}
        </Box>
      ))}
    </Box>
  );
}

function getLineColor(line: string): string {
  if (line.startsWith("- ")) return "error.main";
  if (line.startsWith("+ ")) return "success.main";
  if (line.startsWith("Still says")) return "warning.main";
  return "text.primary";
}
