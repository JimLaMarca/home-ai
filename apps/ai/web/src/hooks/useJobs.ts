import { useCallback, useEffect, useState } from "react";
import { api, type JobFormBody, type JobsResponse } from "../api/client";

const REFRESH_MS = 10_000;

/**
 * The Jobs tab's data. Keeps itself up to date while the tab is on screen, since the AI can change
 * jobs too.
 *
 * @param tabIsShowing whether the tab is on screen; nothing loads while it's hidden
 * @returns the jobs and who they can text (null until they load), any error, and the actions. Each
 *   action throws the server's message if it can't be done.
 */
export function useJobs(tabIsShowing: boolean) {
  const [data, setData] = useState<JobsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!tabIsShowing) return;
    let stopped = false;
    const load = async () => {
      try {
        const response = await api.listJobs();
        if (stopped) return;
        setData(response);
        setError(null);
      } catch (requestError) {
        if (!stopped) setError((requestError as Error).message);
      }
    };
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [tabIsShowing]);

  const saveJob = useCallback(
    async (job: JobFormBody, replacedName: string | null) => setData(await api.saveJob(job, replacedName)),
    [],
  );
  const deleteJob = useCallback(async (name: string) => setData(await api.deleteJob(name)), []);
  const sendJobNow = useCallback(async (name: string) => setData(await api.sendJobNow(name)), []);

  return { data, error, saveJob, deleteJob, sendJobNow };
}
