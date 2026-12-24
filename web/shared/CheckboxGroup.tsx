import Checkbox from "@mui/material/Checkbox";
import FormControl from "@mui/material/FormControl";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormGroup from "@mui/material/FormGroup";
import FormLabel from "@mui/material/FormLabel";

type CheckboxGroupProps<Value extends string> = {
  label: string;
  options: { value: Value; label: string }[];
  chosen: Value[];
  onChange: (chosen: Value[]) => void;
};

/**
 * A few checkboxes under one label, for picking any number of things.
 */
export function CheckboxGroup<Value extends string>({ label, options, chosen, onChange }: CheckboxGroupProps<Value>) {
  const toggle = (value: Value) =>
    onChange(chosen.includes(value) ? chosen.filter((other) => other !== value) : [...chosen, value]);
  return (
    <FormControl component="fieldset">
      <FormLabel component="legend" sx={{ typography: "body2" }}>
        {label}
      </FormLabel>
      <FormGroup row>
        {options.map((option) => (
          <FormControlLabel
            key={option.value}
            label={option.label}
            control={
              <Checkbox size="small" checked={chosen.includes(option.value)} onChange={() => toggle(option.value)} />
            }
          />
        ))}
      </FormGroup>
    </FormControl>
  );
}
