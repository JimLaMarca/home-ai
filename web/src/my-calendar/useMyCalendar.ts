import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MyCalendar } from "../../../src/http/protocol.ts";
import { homeApi } from "#shared/home-client.ts";
import { readSignedInReply } from "#shared/request.ts";

const calendarQuery = queryOptions({
  queryKey: ["my-calendar"],
  queryFn: () => readSignedInReply(homeApi["my-calendar"].$get()),
});

/**
 * Your own calendar, if you added one, and what you can do with it. Both actions throw the server's message if they
 * fail.
 */
export function useMyCalendar() {
  const queryClient = useQueryClient();
  const onSuccess = (calendar: MyCalendar) => queryClient.setQueryData(calendarQuery.queryKey, calendar);
  const { data: calendar, error } = useQuery(calendarQuery);
  const save = useMutation({
    mutationFn: (json: { link: string; isShared: boolean }) =>
      readSignedInReply(homeApi["my-calendar"].$post({ json })),
    onSuccess,
  });
  const remove = useMutation({ mutationFn: () => readSignedInReply(homeApi["my-calendar"].$delete()), onSuccess });
  return { calendar, error, save: save.mutateAsync, remove: remove.mutateAsync };
}
