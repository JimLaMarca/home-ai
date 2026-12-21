import type http from "node:http";
import type { Identity } from "../auth/auth.ts";

/**
 * One request handed to an app that runs inside the home server. Home has already checked the
 * Host header and who's asking before the app sees it.
 */
export type AppRequest = {
  request: http.IncomingMessage;
  response: http.ServerResponse;
  /**
   * the path inside the app, always starting with "/"
   */
  path: string;
  requester: Identity;
};

/**
 * What an app's index.ts gives the home server.
 */
export type MountedApp = {
  start(): Promise<void>;
  handleRequest(appRequest: AppRequest): Promise<void>;
  /**
   * one line for the startup message
   */
  describe(): string;
  stop(): Promise<void>;
};
