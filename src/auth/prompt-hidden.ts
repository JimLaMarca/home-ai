// Piped input (scripts, tests) is read once and handed out a line per prompt.
let pipedLines: string[] | null = null;
async function nextPipedLine(): Promise<string> {
  if (!pipedLines) {
    let text = "";
    for await (const chunk of process.stdin) text += String(chunk);
    pipedLines = text.split(/\r?\n/);
  }
  return pipedLines.shift() ?? "";
}

/**
 * Reads a line without echoing it. Falls back to a plain line when input is piped.
 *
 * @param question the prompt to show, like "New password: "
 * @returns what was typed
 */
export async function promptHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    process.stdout.write(question + "\n");
    return nextPipedLine();
  }
  process.stdout.write(question);
  stdin.setRawMode(true);
  stdin.setEncoding("utf8");
  stdin.resume();
  return new Promise((resolve) => {
    let value = "";
    const handleKeypress = (chunk: string) => {
      for (const character of chunk) {
        if (character === "\r" || character === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", handleKeypress);
          process.stdout.write("\n");
          return resolve(value);
        }
        if (character === "\u0003") {
          process.stdout.write("\n");
          process.exit(130); // Ctrl+C
        }
        if (character === "\u007f" || character === "\b")
          value = value.slice(0, -1); // backspace
        else value += character;
      }
    };
    stdin.on("data", handleKeypress);
  });
}
