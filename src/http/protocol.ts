// The home server's own API shapes, shared with the browser apps. Types only, no code.

/**
 * GET /api/auth, and the reply to POST /api/login, /api/logout and /api/logout-everywhere.
 * user is null when signed out, or when login is off (local-only with no accounts).
 */
export type AuthStatus = { required: boolean; authenticated: boolean; user: string | null; admin: boolean };
export type LoginRequest = { username: string; password: string };

/**
 * What every failed API call answers with, in home and in the apps.
 */
export type ErrorResponse = { error: string };
