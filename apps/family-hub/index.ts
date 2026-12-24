import type { ExternalApp } from "../../src/http/external-app.ts";
import { familyHubConfig } from "./config.ts";

/**
 * Family Hub, as the home server sees it. It has no accounts of its own, so the home login is the
 * only one.
 */
export const familyHubApp: ExternalApp = {
  port: familyHubConfig.port,
  upstreamUrl: familyHubConfig.url,
  topBarSelector: ".topbar",
};
