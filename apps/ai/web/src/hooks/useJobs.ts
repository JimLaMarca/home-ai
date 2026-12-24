import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { readSignedInReply } from "#shared/request.ts";
import type { JobFormBody, JobsResponse } from "../../../api/protocol.ts";
import { aiApi } from "../api/client";

const REFRESH_MS = 10_000;

const jobsQuery = queryOptions({ queryKey: ["jobs"], queryFn: () => readSignedInReply(aiApi.jobs.$get()) });

/**
 * The Jobs tab's data. Keeps itself up to date while the tab is on screen, since the AI can change
 * jobs too.
 *
 * @param tabIsShowing whether the tab is on screen; nothing loads while it's hidden
 * @returns the jobs and who they can text (once they load), any error, and the actions. Each
 *   action throws the server's message if it can't be done.
 */
export function useJobs(tabIsShowing: boolean) {
  const queryClient = useQueryClient();
  const { data, error } = useQuery({ ...jobsQuery, enabled: tabIsShowing, refetchInterval: REFRESH_MS });

  // The server answers every change with the new list.
  const { mutateAsync: update } = useMutation({
    mutationFn: (request: () => Promise<JobsResponse>) => request(),
    onSuccess: (newJobs) => queryClient.setQueryData(jobsQuery.queryKey, newJobs),
  });
  return {
    data,
    error,
    /**
     * Adds a job, or saves changes to one.
     *
     * @param replacedName the job being changed (its name may change too), or null for a new one
     */
    saveJob: (json: JobFormBody, replacedName: string | null) =>
      update(() =>
        readSignedInReply(
          replacedName === null
            ? aiApi.jobs.$post({ json })
            : aiApi.jobs[":name"].$put({ param: { name: replacedName }, json }),
        ),
      ),
    deleteJob: (name: string) => update(() => readSignedInReply(aiApi.jobs[":name"].$delete({ param: { name } }))),
    sendJobNow: (name: string) => update(() => readSignedInReply(aiApi.jobs[":name"].send.$post({ param: { name } }))),
  };
}
