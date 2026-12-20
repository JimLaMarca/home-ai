import { useCallback, useEffect, useState } from "react";
import { api, setUnauthorizedHandler, type AuthStatus } from "../api/client";

/**
 * Who's signed in. null when login is off (local only, no accounts).
 */
export type SignedInUser = { user: string; admin: boolean } | null;

/**
 * Where the app is with signing in: checking, showing the login page, or ready to use.
 */
export type AuthState =
  | { phase: "checking" }
  | { phase: "login"; notice?: string }
  | { phase: "ready"; signedInUser: SignedInUser }
  | { phase: "error"; message: string };

function getSignedInUser(status: AuthStatus): SignedInUser {
  return status.user ? { user: status.user, admin: status.admin } : null;
}

/**
 * Sign-in state for the whole app, plus the actions that change it.
 *
 * @returns the current state, plus login, logout, logoutEverywhere, and retry (checks again after
 *   an error)
 */
export function useAuth() {
  const [state, setState] = useState<AuthState>({ phase: "checking" });

  const checkAuth = useCallback(async () => {
    try {
      const status = await api.getAuthStatus();
      const needsLogin = status.required && !status.authenticated;
      setState(needsLogin ? { phase: "login" } : { phase: "ready", signedInUser: getSignedInUser(status) });
    } catch (error) {
      setState({ phase: "error", message: (error as Error).message });
    }
  }, []);

  useEffect(() => {
    // Any API call that comes back 401 (like after signing out from another device) shows the login page.
    setUnauthorizedHandler(() => setState({ phase: "login", notice: "Your session ended. Please sign in again." }));
    void checkAuth();
  }, [checkAuth]);

  /**
   * Throws with the server's message if the username or password is wrong.
   */
  const login = useCallback(async (username: string, password: string) => {
    const status = await api.login(username, password);
    setState({ phase: "ready", signedInUser: getSignedInUser(status) });
  }, []);

  const logout = useCallback(async () => {
    await api.logout().catch(() => {}); // we show the login page either way
    setState({ phase: "login" });
  }, []);

  const logoutEverywhere = useCallback(async () => {
    await api.logoutEverywhere().catch(() => {});
    setState({ phase: "login", notice: "Signed out on every device." });
  }, []);

  return { state, login, logout, logoutEverywhere, retry: checkAuth };
}
