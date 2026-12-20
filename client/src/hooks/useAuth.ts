// Sign-in state for the whole app: checking -> login page or ready.

import { useCallback, useEffect, useState } from "react";
import { api, setUnauthorizedHandler, type AuthStatus } from "../api/client";

/** Who is signed in. null when login is off (local-only, no accounts). */
export type Account = { user: string; admin: boolean } | null;

export type AuthState =
  | { phase: "checking" }
  | { phase: "login"; notice?: string }
  | { phase: "ready"; account: Account }
  | { phase: "error"; message: string };

const accountOf = (s: AuthStatus): Account => (s.user ? { user: s.user, admin: s.admin } : null);

export function useAuth() {
  const [state, setState] = useState<AuthState>({ phase: "checking" });

  const check = useCallback(async () => {
    try {
      const s = await api.auth();
      setState(s.required && !s.authenticated ? { phase: "login" } : { phase: "ready", account: accountOf(s) });
    } catch (err) {
      setState({ phase: "error", message: (err as Error).message });
    }
  }, []);

  useEffect(() => {
    // Any API call that comes back 401 (e.g. signed out from another device) shows the login page.
    setUnauthorizedHandler(() => setState({ phase: "login", notice: "Your session ended. Please sign in again." }));
    void check();
  }, [check]);

  /** Throws with the server's message if the username or password is wrong. */
  const login = useCallback(async (username: string, password: string) => {
    setState({ phase: "ready", account: accountOf(await api.login(username, password)) });
  }, []);

  const logout = useCallback(async () => {
    await api.logout().catch(() => {}); // signed out locally either way
    setState({ phase: "login" });
  }, []);

  const logoutEverywhere = useCallback(async () => {
    await api.logoutEverywhere().catch(() => {});
    setState({ phase: "login", notice: "Signed out on every device." });
  }, []);

  return { state, login, logout, logoutEverywhere, retry: check };
}
