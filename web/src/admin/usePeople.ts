import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ChangePersonRequest, CreateInviteRequest, PeopleList } from "../../../src/http/protocol.ts";
import { homeApi } from "#shared/home-client.ts";
import { readReply, readSignedInReply } from "#shared/request.ts";

const { people, invites } = homeApi;

/**
 * Goes to the home page if you aren't an admin anymore, like when another admin changed it while
 * this page was open.
 */
async function goHomeIfNotAdmin(): Promise<void> {
  const status = await readReply(homeApi.auth.$get());
  if (!status.admin) window.location.replace("/");
}

/**
 * Asks the server for something only admins can do.
 */
async function askAsAdmin<Reply>(request: Parameters<typeof readSignedInReply<Reply>>[0]): Promise<Reply> {
  try {
    return await readSignedInReply(request);
  } catch (error) {
    await goHomeIfNotAdmin();
    throw error;
  }
}

const peopleQuery = queryOptions({ queryKey: ["people"], queryFn: () => askAsAdmin(people.$get()) });

/**
 * The accounts and invites, and everything the admin page can do with them. Each action throws the server's message
 * if it fails.
 */
export function usePeople() {
  const queryClient = useQueryClient();
  const { data: list, error } = useQuery(peopleQuery);

  // The server answers with the new list, except when it made a link.
  const { mutateAsync: update } = useMutation({
    mutationFn: (request: () => Promise<PeopleList>) => request(),
    onSuccess: (newList) => queryClient.setQueryData(peopleQuery.queryKey, newList),
  });
  const actions = {
    changePerson: (name: string, json: ChangePersonRequest) =>
      update(() => askAsAdmin(people[":name"].$post({ param: { name }, json }))),
    removePerson: (name: string) => update(() => askAsAdmin(people[":name"].$delete({ param: { name } }))),
    signOutPerson: (name: string) => update(() => askAsAdmin(people[":name"]["sign-out"].$post({ param: { name } }))),
    cancelInvite: (id: string) => update(() => askAsAdmin(invites[":id"].$delete({ param: { id } }))),
    createPasswordReset: (name: string) => askAsAdmin(people[":name"]["reset-password"].$post({ param: { name } })),
    createInvite: async (json: CreateInviteRequest) => {
      const link = await askAsAdmin(invites.$post({ json }));
      void queryClient.invalidateQueries(peopleQuery); // the link matters more than the list
      return link;
    },
  };
  return { list, error, actions };
}
