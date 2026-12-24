import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";

export type View = "chat" | "changes" | "logs" | "jobs";

type ViewTabsProps = {
  view: View;
  onViewChange: (view: View) => void;
  /**
   * jobs are only for admins
   */
  showJobs: boolean;
};

/**
 * Switches between the chat, the changes it made, the logs, and the jobs.
 */
export function ViewTabs({ view, onViewChange, showJobs }: ViewTabsProps) {
  return (
    <Tabs
      value={view}
      onChange={(_event, newView: View) => onViewChange(newView)}
      textColor="inherit"
      indicatorColor="primary"
      // Closer together on phones, so they all fit next to the buttons.
      sx={{ flexShrink: 0, "& .MuiTab-root": { minWidth: { xs: 0, sm: 64 }, paddingX: { xs: 0.75, sm: 1.5 } } }}
    >
      <Tab value="chat" label="Chat" />
      <Tab value="changes" label="Changes" />
      <Tab value="logs" label="Logs" />
      {showJobs && <Tab value="jobs" label="Jobs" />}
    </Tabs>
  );
}
