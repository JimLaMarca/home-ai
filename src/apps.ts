import { createAiApp } from "../apps/ai/index.ts";
import { createFamilyHubApp } from "../apps/family-hub/index.ts";
import { createKitchenApp } from "../apps/kitchen/index.ts";
import type { PersonalCalendars } from "./calendars/personal-calendars.ts";
import type { AppEntry } from "./http/app-entry.ts";
import type { ServerStatus } from "./http/protocol.ts";

/**
 * What home gives the apps that need it.
 */
export type AppServices = { calendars: PersonalCalendars; readServerStatus: () => Promise<ServerStatus> };

/**
 * Every app on this server. To add one, see "Add a new app" in the README.
 */
export function createApps(services: AppServices): AppEntry[] {
  return [createAiApp(services), createKitchenApp(), createFamilyHubApp(services)];
}
