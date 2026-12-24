import type { Hono } from "hono";
import type { HomeEnvironment } from "./api.ts";

/**
 * What the index.ts of an app inside the home server gives it.
 */
export type MountedApp = {
  /**
   * Starts the app.
   *
   * @returns its routes, which go under the app's address. Home has already checked who's asking, and that
   *   they may open this app.
   */
  start(): Promise<Hono<HomeEnvironment>>;
  /**
   * one line for the startup message
   */
  describe(): string;
  stop(): Promise<void>;
};
