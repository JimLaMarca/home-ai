import { useCallback, useEffect, useState } from "react";
import type { AuthStatus } from "../../src/http/protocol.ts";
import type { Account } from "./AccountMenu";
import { goToLogin, postAction, requestJson } from "./request";

/**
 * Where a page is with finding out who's signed in. account is null when login is off (local
 * only, no accounts).
 */
export type AccountState =
  | { phase: "checking" }
  | { phase: "ready"; account: Account | null }
  | { phase: "error"; message: string };

async function signOut(): Promise<void> {
  await postAction<AuthStatus>("/api/logout").catch(() => {}); // we go to the login page either way
  goToLogin("/");
}

async function signOutEverywhere(): Promise<void> {
  await postAction<AuthStatus>("/api/logout-everywhere").catch(() => {});
  goToLogin("/", "signed-out-everywhere");
}

/**
 * Finds out who's signed in, and goes to the login page if nobody is.
 *
 * @returns the current state, and retry to check again after an error
 */
export function useAccount(): { state: AccountState; retry: () => Promise<void> } {
  const [state, setState] = useState<AccountState>({ phase: "checking" });

  const checkAccount = useCallback(async () => {
    try {
      const status = await requestJson<AuthStatus>("/api/auth");
      if (status.required && !status.authenticated) return goToLogin(window.location.pathname + window.location.search);
      const account = status.user
        ? { user: status.user, admin: status.admin, onLogout: signOut, onLogoutEverywhere: signOutEverywhere }
        : null;
      setState({ phase: "ready", account });
    } catch (error) {
      setState({ phase: "error", message: (error as Error).message });
    }
  }, []);

  useEffect(() => {
    void checkAccount();
  }, [checkAccount]);

  return { state, retry: checkAccount };
}
