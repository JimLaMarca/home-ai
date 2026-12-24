import { queryOptions, useQuery } from "@tanstack/react-query";
import { readSignedInReply } from "#shared/request.ts";
import { aiApi } from "../api/client";

const BUSY_REFRESH_MS = 3000;

export const statusQuery = queryOptions({
  queryKey: ["status"],
  queryFn: () => readSignedInReply(aiApi.status.$get()),
});

/**
 * The server's status: the model, its tools, and your current chat.
 */
export function useStatus() {
  return useQuery({
    ...statusQuery,
    // A page opened mid-answer doesn't get that reply, so keep checking until the server is free.
    refetchInterval: ({ state }) => (state.data?.busy ? BUSY_REFRESH_MS : false),
  });
}
