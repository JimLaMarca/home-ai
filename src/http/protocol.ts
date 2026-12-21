// The home server's own API shapes, shared with the browser apps. Types only, no code.

/**
 * GET /api/auth, and the reply to POST /api/login, /api/logout and /api/logout-everywhere.
 * user is null when signed out, or when login is off (local-only with no accounts).
 */
export type AuthStatus = { required: boolean; authenticated: boolean; user: string | null; admin: boolean };
export type LoginRequest = { username: string; password: string };

/**
 * GET /api/login-target?next=...: where to go after signing in, already checked by the server.
 */
export type LoginTarget = { url: string };

/**
 * GET /api/me: you, and the apps you can open.
 */
export type AppTile = {
  id: string;
  name: string;
  description: string;
  href: string;
  available: boolean; // false when the app failed to start
};
export type Me = { user: string | null; admin: boolean; apps: AppTile[] };

/**
 * What every failed API call answers with, in home and in the apps.
 */
export type ErrorResponse = { error: string };
