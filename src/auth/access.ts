import type { Identity } from "./auth.ts";

/**
 * Who may open an app. "signed-in" means signed in and allowed that app. "public" (no login) is
 * for later: nothing uses it yet.
 */
export type AccessRule = { kind: "signed-in"; app: string } | { kind: "public" };

/**
 * The one place that decides who can open what. The home page, the app routes, and everything
 * else that guards an app ask this.
 */
export function canOpenApp(requester: Identity, access: AccessRule): boolean {
  if (access.kind === "public") return true;
  if (!requester.required) return true; // login is off: local only, no accounts
  if (!requester.user) return false;
  return requester.apps === null || requester.apps.includes(access.app);
}
