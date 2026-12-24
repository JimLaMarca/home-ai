import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { readSignedInReply } from "#shared/request.ts";
import { aiApi } from "../api/client";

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
  const queryClient = useQueryClient();
  const [pickedRunId, setPickedRunId] = useState<string | null>(null);

  const list = useQuery({
    queryKey: ["logs"],
    queryFn: () => readSignedInReply(aiApi.logs.$get()),
    enabled: tabIsShowing,
    // Keeps the counts in the list fresh while the current run is open.
    refetchInterval: ({ state }) => {
      const currentRunId = state.data?.current ?? null;
      return currentRunId && (pickedRunId ?? currentRunId) === currentRunId ? LIVE_REFRESH_MS : false;
    },
  });
  const currentRunId = list.data?.current ?? null;
  const selectedRunId = pickedRunId ?? currentRunId; // the current run is open until you pick another

  const log = useQuery({
    queryKey: ["logs", selectedRunId],
    queryFn: () => readSignedInReply(aiApi.logs[":runId"].$get({ param: { runId: selectedRunId ?? "" } })),
    enabled: tabIsShowing && selectedRunId !== null,
    refetchInterval: ({ state }) => (state.data?.current ? LIVE_REFRESH_MS : false),
  });

  const deletion = useMutation({
    mutationFn: (runId: string) => readSignedInReply(aiApi.logs[":runId"].$delete({ param: { runId } })),
    onSuccess: async (_reply, runId) => {
      if (runId === pickedRunId) setPickedRunId(null);
      await queryClient.invalidateQueries({ queryKey: ["logs"], exact: true });
    },
  });

  return {
    runs: list.data?.logs ?? [],
    currentRunId,
    selectedRunId,
    selectRun: setPickedRunId,
    events: log.data?.events ?? [],
    error: list.error ?? log.error,
    /**
     * Deletes a run for good, and goes back to the current one if it was open.
     *
     * @throws the server's message if it can't be deleted (like a run that's still going)
     */
    deleteRun: deletion.mutateAsync,
  };
}
