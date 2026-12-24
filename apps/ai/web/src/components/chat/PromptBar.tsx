import StopIcon from "@mui/icons-material/Stop";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import InputBase from "@mui/material/InputBase";
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { monoFont } from "../../../../../../web/shared/theme";
import { ThinkHarderButton } from "./ThinkHarderButton";

type PromptBarProps = {
  disabled: boolean;
  /**
   * shows the Stop button
   */
  running: boolean;
  onStop: () => void;
  onSubmit: (text: string, thinkHarder: boolean) => void;
  onClearScreen: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
};

/**
 * The "you ›" input line. Works like a shell: ↑/↓ go through what you've typed, Ctrl+L clears the
 * screen.
 */
export function PromptBar({ disabled, running, onStop, onSubmit, onClearScreen, inputRef }: PromptBarProps) {
  const [value, setValue] = useState("");
  const [thinkHarder, setThinkHarder] = useState(false);
  const history = useRef<string[]>([]);
  const historyPosition = useRef(0); // history.length means "past the newest entry": a blank line

  // Put the cursor back in the prompt when the agent finishes.
  useEffect(() => {
    if (!disabled) inputRef.current?.focus();
  }, [disabled, inputRef]);

  const submit = () => {
    const text = value.trim();
    if (!text || disabled) return;
    history.current.push(text);
    historyPosition.current = history.current.length;
    setValue("");
    onSubmit(text, thinkHarder);
    if (!text.startsWith("/")) setThinkHarder(false); // it's for one message at a time
  };

  const showOlderHistory = () => {
    if (historyPosition.current === 0) return;
    historyPosition.current -= 1;
    setValue(history.current[historyPosition.current] ?? "");
  };

  const showNewerHistory = () => {
    historyPosition.current = Math.min(historyPosition.current + 1, history.current.length);
    setValue(history.current[historyPosition.current] ?? "");
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      showOlderHistory();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      showNewerHistory();
    } else if (event.key === "l" && event.ctrlKey) {
      event.preventDefault();
      onClearScreen();
    }
  };

  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: "1ch",
        paddingX: 2,
        paddingTop: 1.25,
        paddingBottom: 1.75,
        fontFamily: monoFont,
      }}
    >
      <Box component="label" htmlFor="prompt-input" sx={{ color: "primary.main", whiteSpace: "nowrap" }}>
        you ›
      </Box>
      <InputBase
        id="prompt-input"
        fullWidth
        autoFocus
        autoComplete="off"
        placeholder={running ? "working…" : "ask something, or /help"}
        value={value}
        disabled={disabled}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={handleKeyDown}
        inputRef={inputRef}
        sx={{ fontFamily: monoFont, fontSize: 14, "& input": { caretColor: (theme) => theme.palette.primary.main } }}
      />
      {!running && (
        <ThinkHarderButton
          selected={thinkHarder}
          onToggle={() => {
            setThinkHarder(!thinkHarder);
            inputRef.current?.focus();
          }}
        />
      )}
      {running && (
        <Button
          size="small"
          variant="outlined"
          color="error"
          startIcon={<StopIcon />}
          onClick={onStop}
          sx={{ flexShrink: 0 }}
        >
          Stop
        </Button>
      )}
    </Box>
  );
}
