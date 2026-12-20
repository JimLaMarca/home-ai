// The Logs tab's data: the list of runs, the selected run's events, and live updates for the
// current run while it's on screen.

import { useCallback, useEffect, useState } from "react";
import { api, type LogEvent, type LogSummary } from "../api/client";

const LIVE_INTERVAL_MS = 2000;

export function useLogs(active: boolean) {
  const [runs, setRuns] = useState<LogSummary[]>([]);
  const [currentRunId, setCurrentRunId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [events, setEvents] = useState<LogEvent[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadRuns = useCallback(async () => {
    const { current, logs } = await api.logs();
    setRuns(logs);
    setCurrentRunId(current);
    setSelected((prev) => prev ?? current); // open the current run by default
  }, []);

  // Load the run list whenever the tab is opened.
  useEffect(() => {
    if (!active) return;
    loadRuns().catch((err: Error) => setError(err.message));
  }, [active, loadRuns]);

  // Load the selected run, and keep reloading it while it's the live one and visible.
  useEffect(() => {
    if (!active || !selected) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const load = async () => {
      try {
        const log = await api.log(selected);
        if (cancelled) return;
        setEvents(log.events);
        setError(null);
        if (log.current) {
          await loadRuns(); // keep the list's counts fresh too
          if (!cancelled) timer = setTimeout(load, LIVE_INTERVAL_MS);
        }
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      }
    };
    void load();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, selected, loadRuns]);

  return { runs, currentRunId, selected, select: setSelected, events, error };
}
