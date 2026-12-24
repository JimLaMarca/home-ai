// Every app on this server. To add one, see "Add a new app" in the README.

import { createAiApp } from "../apps/ai/index.ts";
import { familyHubApp } from "../apps/family-hub/index.ts";
import { kitchenApp } from "../apps/kitchen/index.ts";
import type { AccessRule } from "./auth/access.ts";
import { config } from "./config.ts";
import type { ExternalApp } from "./http/external-app.ts";
import type { MountedApp } from "./http/mounted-app.ts";

type AppBasics = {
  /**
   * short name for access lists, like `npm run user -- apps jim ai`
   */
  id: string;
  name: string;
  description: string;
  /**
   * where the home page tile goes
   */
  href: string;
  access: AccessRule;
};

/**
 * "mounted" apps run inside the home server, under their href. "external" apps have their own
 * port behind a gateway that checks the home login.
 */
export type AppEntry = AppBasics & ({ kind: "mounted"; app: MountedApp } | { kind: "external"; app: ExternalApp });

export const apps: AppEntry[] = [
  {
    id: "ai",
    name: "AI",
    description: "Chat with the assistant that runs on this computer.",
    href: "/ai/",
    access: { kind: "signed-in", app: "ai" },
    kind: "mounted",
    app: createAiApp(),
  },
  {
    id: "kitchen",
    name: "Kitchen",
    description: "Recipes, meal plans and shopping lists.",
    href: `https://${config.publicHost}:${kitchenApp.port}/`,
    access: { kind: "signed-in", app: "kitchen" },
    kind: "external",
    app: kitchenApp,
  },
  {
    id: "family-hub",
    name: "Family Hub",
    description: "The family calendar and to-dos.",
    href: `https://${config.publicHost}:${familyHubApp.port}/`,
    access: { kind: "signed-in", app: "family-hub" },
    kind: "external",
    app: familyHubApp,
  },
];
