import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MyPasskeys } from "../../../src/http/protocol.ts";
import { homeApi } from "#shared/home-client.ts";
import { readSignedInReply } from "#shared/request.ts";
import { addPasskey } from "./passkeys";

const myPasskeysQuery = queryOptions({
  queryKey: ["my-passkeys"],
  queryFn: () => readSignedInReply(homeApi["my-passkeys"].$get()),
});

/**
 * Your passkeys, and adding and removing them.
 */
export function useMyPasskeys() {
  const queryClient = useQueryClient();
  const onSuccess = (mine: MyPasskeys) => queryClient.setQueryData(myPasskeysQuery.queryKey, mine);
  const { data: mine, error } = useQuery(myPasskeysQuery);
  const add = useMutation({ mutationFn: addPasskey, onSuccess });
  const remove = useMutation({
    mutationFn: (id: string) => readSignedInReply(homeApi["my-passkeys"][":id"].$delete({ param: { id } })),
    onSuccess,
  });
  return { mine, error: add.error ?? remove.error ?? error, isWorking: add.isPending || remove.isPending, add, remove };
}
