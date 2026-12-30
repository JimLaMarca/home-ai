import path from "node:path";
import type { ExternalAppEntry } from "../../src/http/app-entry.ts";
import { kitchenConfig } from "./config.ts";

/**
 * Kitchen, as the home server sees it. It's Mealie, behind the gateway.
 */
export function createKitchenApp(): ExternalAppEntry {
  const { port, address, mealieUrl, loginSecret, dataFolder } = kitchenConfig;
  return {
    id: "kitchen",
    name: "Kitchen",
    description: "Recipes, meal plans and shopping lists.",
    href: `${address}/`,
    kind: "external",
    app: {
      port,
      upstreamUrl: mealieUrl,
      container: {
        name: "kitchen-mealie",
        checkPath: "/api/app/about",
        composeScript: path.join(import.meta.dirname, "compose.ts"),
        data: { folder: dataFolder, mountedAt: "/app/data" },
      },
      loginCookies: [
        { name: "mealie.access_token", path: "/" },
        { name: "mealie.oidc_id_token", path: "/api/auth" },
        { name: "session", path: "/" }, // a login in progress
      ],
      tokenCookie: "mealie.access_token",
      topBarSelector: ".v-app-bar .v-toolbar__content",
      // Mealie's setting for this (in docker-compose.yml) only hides the form.
      blockedPaths: ["/api/auth/token"],
      ...(loginSecret ? { login: { secret: loginSecret, returnPath: "/login" } } : {}),
    },
  };
}
