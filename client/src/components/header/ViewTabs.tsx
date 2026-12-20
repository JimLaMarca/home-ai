import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";

export type View = "chat" | "logs";

type ViewTabsProps = {
  view: View;
  onViewChange: (view: View) => void;
};

/**
 * Switches between the chat and the logs.
 */
export function ViewTabs({ view, onViewChange }: ViewTabsProps) {
  return (
    <Tabs value={view} onChange={(_event, newView: View) => onViewChange(newView)} textColor="inherit" indicatorColor="primary">
      <Tab value="chat" label="Chat" />
      <Tab value="logs" label="Logs" />
    </Tabs>
  );
}
