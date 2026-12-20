import { useCallback, useEffect, useState } from "react";
import { api, type LogEvent, type LogSummary } from "../api/client";

const LIVE_REFRESH_MS = 2000;

/**
 * The Logs tab's data: the list of runs, the selected run's events, and live updates for
 * the current run while it's on screen. Does nothing while the tab isn't showing.
 *
 * @param tabIsShowing whether the Logs tab is on screen; nothing loads while it's hidden
 * @returns the runs, which one is current and selected, the selected run's events, selectRun,
 *   deleteRun, and any error
 */
export function useLogs(tabIsShowing: boolean) {
  const [runs, setRuns] = useState<LogSummary[]>([]);
  const [currentRunId, setCurrentRunId] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [events, setEvents] = useState<LogEvent[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadRunList = useCallback(async () => {
    const { current, logs } = await api.listLogs();
    setRuns(logs);
    setCurrentRunId(current);
    setSelectedRunId((previous) => previous ?? current); // open the current run by default
  }, []);

  // Load the run list whenever the tab opens.
  useEffect(() => {
    if (!tabIsShowing) return;
    loadRunList().catch((requestError: Error) => setError(requestError.message));
  }, [tabIsShowing, loadRunList]);

  // Load the selected run, and keep reloading it while it's the live one and on screen.
  useEffect(() => {
    if (!tabIsShowing || !selectedRunId) return;
    let stopped = false;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;

    const loadSelectedRun = async () => {
      try {
        const log = await api.getLog(selectedRunId);
        if (stopped) return;
        setEvents(log.events);
        setError(null);
        if (log.current) {
          await loadRunList(); // keeps the counts in the list fresh too
          if (!stopped) refreshTimer = setTimeout(loadSelectedRun, LIVE_REFRESH_MS);
        }
      } catch (requestError) {
        if (!stopped) setError((requestError as Error).message);
      }
    };
    void loadSelectedRun();

    return () => {
      stopped = true;
      clearTimeout(refreshTimer);
    };
  }, [tabIsShowing, selectedRunId, loadRunList]);

  /**
   * Deletes a run for good, then refreshes the list and goes back to the current run.
   *
   * @throws the server's message if it can't be deleted (like a run that's still going)
   */
  const deleteRun = useCallback(
    async (runId: string) => {
      await api.deleteLog(runId);
      setSelectedRunId((previous) => (previous === runId ? currentRunId : previous));
      setEvents([]);
      await loadRunList();
    },
    [currentRunId, loadRunList],
  );

  return { runs, currentRunId, selectedRunId, selectRun: setSelectedRunId, events, error, deleteRun };
}
