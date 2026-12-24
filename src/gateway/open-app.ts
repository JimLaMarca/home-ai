import { randomBytes } from "node:crypto";
import { Hono } from "hono";
import { canOpenApp } from "../auth/access.ts";
import { readCookie, SESSION_COOKIE } from "../auth/session-cookie.ts";
import type { HomeEnvironment } from "../http/api.ts";
import type { AppEntry } from "../http/app-entry.ts";
import { buildMessagePage } from "../http/pages.ts";
import type { AppSignIns } from "./app-sign-ins.ts";

/**
 * Where an app's gateway takes the one-time code.
 */
export const ENTER_PATH = "/home-ai-enter";

/**
 * Remembers which browser asked to get into an app. "__Host-" makes browsers refuse one from any other site on the
 * same domain.
 */
export const STATE_COOKIE = "__Host-home_ai_enter";
const STATE_SECONDS = 60 * 60; // signing in at home happens in between

/**
 * Sends a browser home to fetch its login, for an app with a name of its own.
 *
 * @param cookieHeader the request's cookies. A second tab uses the same secret, so both work
 * @param path the page they wanted
 */
export function buildTripHome(homeOrigin: string, appId: string, cookieHeader: string | undefined, path: string) {
  const state = readCookie(cookieHeader, STATE_COOKIE) ?? randomBytes(32).toString("base64url");
  return {
    location: `${homeOrigin}/open/${appId}?${new URLSearchParams({ state, path })}`,
    cookie: `${STATE_COOKIE}=${state}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${STATE_SECONDS}`,
  };
}

/**
 * The other half, at home: checks you're signed in and may open the app, then sends you back with a one-time code.
 */
export function createOpenAppRoutes(apps: AppEntry[], appSignIns: AppSignIns) {
  return new Hono<HomeEnvironment>().get("/open/:id", (context) => {
    const { requester } = context.var;
    const app = apps.find((entry) => entry.kind === "external" && entry.id === context.req.param("id"));
    const { state, path = "/" } = context.req.query();
    if (!app || !state) return context.redirect("/");

    const sessionToken = readCookie(context.req.header("cookie"), SESSION_COOKIE);
    if (!requester.user || !sessionToken) {
      const { pathname, search } = new URL(context.req.url);
      return context.redirect(`/login?next=${encodeURIComponent(pathname + search)}`);
    }
    if (!canOpenApp(requester, app.id)) {
      const message = `Your account can't open ${app.name}. Ask whoever runs this server.`;
      return context.html(buildMessagePage("No access", message), 403);
    }
    const code = appSignIns.add({ appId: app.id, state, sessionToken, path });
    return context.redirect(`${new URL(app.href).origin}${ENTER_PATH}?code=${code}`);
  });
}
