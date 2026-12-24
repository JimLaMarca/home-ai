import { CheckboxGroup } from "#shared/CheckboxGroup.tsx";
import type { PeopleList } from "../../../src/http/protocol.ts";

type AppChoicesProps = {
  apps: PeopleList["apps"];
  chosen: string[];
  onChange: (appIds: string[]) => void;
};

/**
 * A checkbox for each app someone could open.
 */
export function AppChoices({ apps, chosen, onChange }: AppChoicesProps) {
  const options = apps.map((app) => ({ value: app.id, label: app.name }));
  return <CheckboxGroup label="Apps they can open" options={options} chosen={chosen} onChange={onChange} />;
}
