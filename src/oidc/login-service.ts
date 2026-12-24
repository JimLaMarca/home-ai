// Signs people in to apps that have their own accounts, like Kitchen, using their home login. It
// speaks OpenID Connect (OIDC), the standard behind "Sign in with Google" buttons:
//
//   1. The app sends the browser to /oidc/auth.
//   2. We check the home login and send the browser back to the app with a short-lived code. If
//      nobody is signed in, the login page comes first.
//   3. The app's server swaps the code (plus its secret) for a signed message saying who it is.
//
// The library, oidc-provider, handles the protocol. This file decides who gets in.

import type http from "node:http";
import { Provider, type Configuration, type KoaContextWithOIDC } from "oidc-provider";
import type { AppEntry } from "../http/app-entry.ts";
import { canOpenApp } from "../auth/access.ts";
import type { Auth } from "../auth/auth.ts";
import type { UserStore } from "../auth/users.ts";
import { sendError } from "../http/json.ts";
import { buildMessagePage, redirectTo } from "../http/pages.ts";
import { buildClaims } from "./claims.ts";
import type { OidcKeys } from "./keys.ts";
import { MemoryStorage } from "./memory-storage.ts";

const MOUNT_PATH = "/oidc";
const SCOPES = "openid profile email groups";

// The only addresses the login service answers.
const PUBLIC_ROUTES = [
  /^GET \/oidc\/\.well-known\/openid-configuration$/,
  /^GET \/oidc\/jwks$/,
  /^GET \/oidc\/auth(\/[\w-]+)?$/,
  /^GET \/oidc\/me$/,
  /^POST \/oidc\/token$/, // a form from an app's server, which needs the app's secret
];

export type LoginService = {
  handleRequest: (request: http.IncomingMessage, response: http.ServerResponse, url: URL) => Promise<void>;
};

type LoginServiceOptions = {
  /**
   * home's address, like "https://mac.local:4321"
   */
  homeOrigin: string;
  apps: AppEntry[];
  auth: Auth;
  users: UserStore;
  keys: OidcKeys;
};

/**
 * Makes the login service for every app that has a login secret.
 */
export function createLoginService({ homeOrigin, apps, auth, users, keys }: LoginServiceOptions): LoginService {
  // An app's ID here is also its client ID in the protocol.
  const clientApps = apps.flatMap((app) =>
    app.kind === "external" && app.app.login ? [{ ...app, login: app.app.login }] : [],
  );

  const configuration: Configuration = {
    adapter: MemoryStorage,
    clients: clientApps.map(({ id, href, login }) => ({
      client_id: id,
      client_secret: login.secret,
      redirect_uris: [new URL(login.returnPath, href).href],
      response_types: ["code"],
      grant_types: ["authorization_code"],
    })),
    jwks: { keys: [keys.signingKey] },
    cookies: { keys: [keys.cookieKey] },
    responseTypes: ["code"],
    pkce: { required: () => true },
    scopes: SCOPES.split(" "),
    claims: {
      openid: ["sub"],
      profile: ["name", "preferred_username"],
      email: ["email", "email_verified"],
      groups: ["groups"],
    },
    conformIdTokenClaims: false, // put everything in the signed message, where Mealie looks
    features: {
      devInteractions: { enabled: false },
      dPoP: { enabled: false },
      pushedAuthorizationRequests: { enabled: false },
      resourceIndicators: { enabled: false },
      rpInitiatedLogout: { enabled: false },
    },
    ttl: {
      AuthorizationCode: 60,
      AccessToken: 5 * 60,
      IdToken: 5 * 60,
      Interaction: 30 * 60,
      Session: 60 * 60,
      Grant: 60 * 60,
    },
    interactions: { url: (_context, interaction) => `${MOUNT_PATH}/interaction/${interaction.uid}` },
    findAccount: async (context, username) => {
      const user = await users.get(username);
      const appId = context.oidc.client?.clientId;
      if (!user || !appId) return undefined;
      return { accountId: user.username, claims: () => buildClaims(user, appId) };
    },
    // These are our own apps, so nobody has to click "allow".
    loadExistingGrant: async (context: KoaContextWithOIDC) => {
      const { client, session, provider } = context.oidc;
      if (!client || !session?.accountId) return undefined;
      const grant = new provider.Grant({ clientId: client.clientId, accountId: session.accountId });
      grant.addOIDCScope(SCOPES);
      await grant.save();
      return grant;
    },
    renderError: (context, _details, error) => {
      console.error(`[oidc] ${error.name}: ${error.message}`);
      context.type = "html";
      context.body = buildMessagePage(
        "Couldn't sign you in",
        "That sign-in expired or wasn't valid. Go back to the home page and try again.",
      );
    },
  };

  const provider = new Provider(homeOrigin + MOUNT_PATH, configuration);
  provider.proxy = true; // believe the header that handleRequest sets
  const handleProtocol = provider.callback();
  provider.on("server_error", (_context, error) => console.error(`[oidc] ${String(error)}`));

  /**
   * Step 2: decides whether the person at this browser gets into the app.
   */
  async function handleInteraction(
    request: http.IncomingMessage,
    response: http.ServerResponse,
    url: URL,
  ): Promise<void> {
    const requester = await auth.identify(request.headers.cookie);
    if (!requester.user) return redirectTo(response, `/login?next=${encodeURIComponent(url.pathname)}`);

    const { params } = await provider.interactionDetails(request, response);
    const app = clientApps.find((clientApp) => clientApp.id === params.client_id);
    const result =
      app && canOpenApp(requester, app.id)
        ? { login: { accountId: requester.user, remember: false } }
        : { error: "access_denied", error_description: "This account can't open this app." };
    await provider.interactionFinished(request, response, result, { mergeWithLastSubmission: false });
  }

  async function handleRequest(request: http.IncomingMessage, response: http.ServerResponse, url: URL): Promise<void> {
    if (request.method === "GET" && url.pathname.startsWith(`${MOUNT_PATH}/interaction/`)) {
      try {
        return await handleInteraction(request, response, url);
      } catch (error) {
        // An old or made-up link. Starting again from the app fixes it.
        console.error(`[oidc] ${String(error)}`);
        return redirectTo(response, "/");
      }
    }
    if (!PUBLIC_ROUTES.some((route) => route.test(`${request.method} ${url.pathname}`)))
      return sendError(response, 404, "Not found");

    // The library remembers who signed in last, in its own cookie. Leave that out, so the home
    // login always decides, even when two people share a browser.
    const cookies = (request.headers.cookie ?? "").split(";").filter((cookie) => !cookie.trim().startsWith("_session"));
    request.headers.cookie = cookies.join(";");

    // The library builds its addresses from these. Behind a proxy that handles HTTPS, it would write "http://".
    request.headers["x-forwarded-proto"] = new URL(homeOrigin).protocol.slice(0, -1);
    delete request.headers["x-forwarded-host"];

    // The library works out where it's mounted by comparing these two.
    Object.assign(request, { originalUrl: request.url });
    request.url = url.pathname.slice(MOUNT_PATH.length) + url.search;
    await handleProtocol(request, response);
  }

  return { handleRequest };
}
