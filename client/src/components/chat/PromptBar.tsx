import Box from "@mui/material/Box";
import InputBase from "@mui/material/InputBase";
import { useEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { monoFont } from "../../theme";

type Props = {
  disabled: boolean;
  onSubmit: (text: string) => void;
  onClearScreen: () => void;
  inputRef: Ref<HTMLInputElement>;
};

/** The "you ›" input line, with ↑/↓ history and Ctrl+L to clear, like a shell. */
export function PromptBar({ disabled, onSubmit, onClearScreen, inputRef }: Props) {
  const [value, setValue] = useState("");
  const history = useRef<string[]>([]);
  const historyIndex = useRef(0);
  const localRef = useRef<HTMLInputElement | null>(null);

  // Give focus back when the agent finishes.
  useEffect(() => {
    if (!disabled) localRef.current?.focus();
  }, [disabled]);

  const submit = () => {
    const text = value.trim();
    if (!text || disabled) return;
    history.current.push(text);
    historyIndex.current = history.current.length;
    setValue("");
    onSubmit(text);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const h = history.current;
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "ArrowUp" && historyIndex.current > 0) {
      e.preventDefault();
      setValue(h[--historyIndex.current] ?? "");
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      historyIndex.current = Math.min(historyIndex.current + 1, h.length);
      setValue(h[historyIndex.current] ?? "");
    } else if (e.key === "l" && e.ctrlKey) {
      e.preventDefault();
      onClearScreen();
    }
  };

  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: "1ch", px: 2, pt: 1.25, pb: 1.75, fontFamily: monoFont }}>
      <Box component="label" htmlFor="prompt-input" sx={{ color: "primary.main", whiteSpace: "nowrap" }}>
        you ›
      </Box>
      <InputBase
        id="prompt-input"
        fullWidth
        autoFocus
        autoComplete="off"
        placeholder="ask something, or /help"
        value={value}
        disabled={disabled}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={onKeyDown}
        inputRef={(el: HTMLInputElement | null) => {
          localRef.current = el;
          if (typeof inputRef === "function") inputRef(el);
          else if (inputRef) inputRef.current = el;
        }}
        sx={{ fontFamily: monoFont, fontSize: 14, "& input": { caretColor: (t) => t.palette.primary.main } }}
      />
    </Box>
  );
}
