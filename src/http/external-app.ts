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
