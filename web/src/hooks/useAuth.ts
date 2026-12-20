// Login state for the whole app: checking -> login page or ready.

import { useCallback, useEffect, useState } from "react";
import { api, setUnauthorizedHandler } from "../api/client";

export type AuthState =
  | { phase: "checking" }
  | { phase: "login"; notice?: string }
  | { phase: "ready"; required: boolean }
  | { phase: "error"; message: string };

export function useAuth() {
  const [state, setState] = useState<AuthState>({ phase: "checking" });

  const check = useCallback(async () => {
    try {
      const { required, authenticated } = await api.auth();
      setState(required && !authenticated ? { phase: "login" } : { phase: "ready", required });
    } catch (err) {
      setState({ phase: "error", message: (err as Error).message });
    }
  }, []);

  useEffect(() => {
    // Any API call that comes back 401 (e.g. the server restarted) sends us to the login page.
    setUnauthorizedHandler(() => setState({ phase: "login", notice: "Your session ended. Please sign in again." }));
    void check();
  }, [check]);

  /** Throws with the server's message if the password is wrong. */
  const login = useCallback(async (password: string) => {
    await api.login(password);
    setState({ phase: "ready", required: true });
  }, []);

  const logout = useCallback(async () => {
    await api.logout().catch(() => {}); // signed out locally either way
    setState({ phase: "login" });
  }, []);

  return { state, login, logout, retry: check };
}
