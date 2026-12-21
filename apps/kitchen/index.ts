import type { ExternalApp } from "../../src/http/external-app.ts";
import { kitchenConfig } from "./config.ts";

/**
 * Kitchen, as the home server sees it: the gateway's port, and where Mealie listens.
 */
export const kitchenApp: ExternalApp = {
  port: kitchenConfig.port,
  upstreamUrl: kitchenConfig.mealieUrl,
  loginCookies: [
    { name: "mealie.access_token", path: "/" },
    { name: "mealie.oidc_id_token", path: "/api/auth" },
    { name: "session", path: "/" }, // a login in progress
  ],
  tokenCookie: "mealie.access_token",
  topBarSelector: ".v-app-bar .v-toolbar__content",
  // Mealie's setting for this (in docker-compose.yml) only hides the form.
  blockedPaths: ["/api/auth/token"],
  ...(kitchenConfig.loginSecret ? { login: { secret: kitchenConfig.loginSecret, returnPath: "/login" } } : {}),
};
