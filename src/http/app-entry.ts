import type { ExternalApp } from "./external-app.ts";
import type { MountedApp } from "./mounted-app.ts";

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
};

/**
 * An app on this server. Each one describes itself in its own index.ts.
 *
 * "mounted" apps run inside the home server, under their href. "external" apps have their own
 * port behind a gateway that checks the home login.
 */
export type MountedAppEntry = AppBasics & { kind: "mounted"; app: MountedApp };
export type ExternalAppEntry = AppBasics & { kind: "external"; app: ExternalApp };
export type AppEntry = MountedAppEntry | ExternalAppEntry;
