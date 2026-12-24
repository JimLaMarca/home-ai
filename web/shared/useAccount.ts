import { queryOptions, useQuery } from "@tanstack/react-query";
import type { Account } from "./AccountMenu";
import { homeApi } from "./home-client";
import { goToLogin, readReply } from "./request";

/**
 * Who's signed in, if anyone. This one works signed out too.
 */
export const authQuery = queryOptions({
  queryKey: ["auth"],
  queryFn: () => readReply(homeApi.auth.$get()),
});

async function signOut(): Promise<void> {
  await homeApi.logout.$post().catch(() => {}); // we go to the login page either way
  goToLogin("/");
}

async function signOutEverywhere(): Promise<void> {
  await homeApi["logout-everywhere"].$post().catch(() => {});
  goToLogin("/", "signed-out-everywhere");
}

/**
 * Where a page is with finding out who's signed in. account is null when login is off (local
 * only, no accounts).
 */
export type AccountState =
  { phase: "checking" } | { phase: "ready"; account: Account | null } | { phase: "error"; message: string };

/**
 * Finds out who's signed in, and goes to the login page if nobody is.
 *
 * @returns the current state, and retry to check again after an error
 */
export function useAccount(): { state: AccountState; retry: () => void } {
  // Once is enough. After that, any request that gets refused goes to the login page.
  const { data, error, refetch } = useQuery({
    ...authQuery,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async () => {
      const status = await readReply(homeApi.auth.$get());
      if (!status.authenticated) goToLogin(window.location.pathname + window.location.search);
      return status;
    },
  });
  const retry = () => void refetch();
  if (error) return { state: { phase: "error", message: error.message }, retry };
  if (!data?.authenticated) return { state: { phase: "checking" }, retry };
  const account = data.user
    ? { user: data.user, admin: data.admin, onLogout: signOut, onLogoutEverywhere: signOutEverywhere }
    : null;
  return { state: { phase: "ready", account }, retry };
}
