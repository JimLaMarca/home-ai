import type { Identity } from "./auth.ts";

/**
 * The one place that decides who can open what. The home page, the app routes, and everything
 * else that guards an app ask this.
 *
 * @param appId the app's short name, like "kitchen"
 */
export function canOpenApp(requester: Identity, appId: string): boolean {
  if (!requester.required) return true; // login is off: local only, no accounts
  if (!requester.user) return false;
  return requester.apps === null || requester.apps.includes(appId);
}
