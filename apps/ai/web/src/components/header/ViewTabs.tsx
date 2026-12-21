import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";

export type View = "chat" | "changes" | "logs";

type ViewTabsProps = {
  view: View;
  onViewChange: (view: View) => void;
};

/**
 * Switches between the chat, the changes it made, and the logs.
 */
export function ViewTabs({ view, onViewChange }: ViewTabsProps) {
  return (
    <Tabs value={view} onChange={(_event, newView: View) => onViewChange(newView)} textColor="inherit" indicatorColor="primary" sx={{ flexShrink: 0 }}>
      <Tab value="chat" label="Chat" />
      <Tab value="changes" label="Changes" />
      <Tab value="logs" label="Logs" />
    </Tabs>
  );
}
