import { useQuery } from "@tanstack/react-query";
import { readSignedInReply } from "#shared/request.ts";
import { aiApi } from "../api/client";

/**
 * The Changes tab's data: approved changes, newest first. Reloads each time the tab opens.
 *
 * @param tabIsShowing whether the tab is on screen; nothing loads while it's hidden
 */
export function useChanges(tabIsShowing: boolean) {
  return useQuery({
    queryKey: ["changes"],
    queryFn: async () => (await readSignedInReply(aiApi.changes.$get())).changes,
    enabled: tabIsShowing,
  });
}
