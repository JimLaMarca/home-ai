import Checkbox from "@mui/material/Checkbox";
import FormControl from "@mui/material/FormControl";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormGroup from "@mui/material/FormGroup";
import FormLabel from "@mui/material/FormLabel";
import type { PeopleList } from "../../../src/http/protocol.ts";

type AppChoicesProps = {
  apps: PeopleList["apps"];
  chosen: string[];
  onChange: (appIds: string[]) => void;
  disabled?: boolean;
};

/**
 * A checkbox for each app someone could open.
 */
export function AppChoices({ apps, chosen, onChange, disabled = false }: AppChoicesProps) {
  const toggleApp = (appId: string, isChosen: boolean) => {
    onChange(isChosen ? [...chosen, appId] : chosen.filter((chosenId) => chosenId !== appId));
  };
  return (
    <FormControl component="fieldset" disabled={disabled}>
      <FormLabel component="legend">Apps they can open</FormLabel>
      <FormGroup>
        {apps.map((app) => (
          <FormControlLabel
            key={app.id}
            label={app.name}
            control={
              <Checkbox
                checked={chosen.includes(app.id)}
                onChange={(event) => toggleApp(app.id, event.target.checked)}
              />
            }
          />
        ))}
      </FormGroup>
    </FormControl>
  );
}
