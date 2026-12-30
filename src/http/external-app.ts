/**
 * @property homePath a page on the home server, like "/#my-calendar"
 * @property icon the "d" of a 24x24 SVG path
 */
export type TopBarLink = { title: string; homePath: string; icon: string };

/**
 * An app that runs as its own server, on an address only this machine can reach. People get to it
 * through a gateway: an HTTPS port here that checks the home login first (src/gateway).
 */
export type ExternalApp = {
  /**
   * the gateway's port, the one people's browsers use
   */
  port: number;
  /**
   * where the app itself listens, like "http://127.0.0.1:9000"
   */
  upstreamUrl: string;
  /**
   * The app's container. `npm start` starts and stops it, and the server status checks on it.
   */
  container?: {
    /**
     * its container_name in the app's docker-compose.yml
     */
    name: string;
    /**
     * a page of the app's that answers with JSON when it's working
     */
    checkPath: string;
    /**
     * the full path of the script that starts it with "up" and stops it with "down"
     */
    composeScript: string;
    /**
     * Where the app keeps its data: the folder on this computer, and where the container sees it. The nightly backup
     * copies it with Python inside the container, so the image has to have that.
     */
    data: {
      folder: string;
      mountedAt: string;
      /**
       * What the app refreshes by itself, which is no reason for a new backup. For each table, which rows, in SQL.
       */
      refreshedRows?: Record<string, string>;
    };
  };
  /**
   * The cookies the app keeps its own login in. The gateway ties them to the home login, so one
   * person never ends up in another person's account on a shared browser. Leave it out for an app
   * without accounts: it gets no cookies at all, since browsers would send it other apps' ones too.
   */
  loginCookies?: { name: string; path: string }[];
  /**
   * the login cookie that the app's page also sends as an "Authorization: Bearer" header
   */
  tokenCookie?: string;
  /**
   * Addresses the gateway refuses, like "/api/auth/token" for signing in with the app's own
   * password.
   */
  blockedPaths?: string[];
  /**
   * Finds the app's top bar on its pages, for the link back to the home page (src/gateway/home-link.ts).
   * Without it, the pages get no link.
   */
  topBarSelector?: string;
  /**
   * Adds something to some of the app's JSON replies, like the calendars people share. The app's own server
   * never gets it.
   */
  changedReplies?: {
    /**
     * the addresses, like "/api/calendar"
     */
    paths: string[];
    change: (body: unknown, url: URL) => Promise<unknown>;
  };
  /**
   * One more link in the app's top bar, next to the one back home.
   */
  topBarLink?: TopBarLink;
  /**
   * Lets people into the app with their home login (src/oidc). Without it, an app with
   * accounts asks for its own username and password.
   */
  login?: {
    /**
     * shared with the app, so only its server can finish a login
     */
    secret: string;
    /**
     * the app's page that people come back to, like "/login"
     */
    returnPath: string;
  };
};
