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
 * One account on the admin page. apps is null when they can open every app, including new ones.
 */
export type Person = { username: string; admin: boolean; apps: string[] | null; createdAt: string };

/**
 * An invite nobody has used yet. The link itself is only shown once, when it's made.
 */
export type Invite = { id: string; note: string; apps: string[]; createdBy: string; expiresAt: string };

/**
 * GET /api/people: everything the admin page shows.
 */
export type PeopleList = { people: Person[]; invites: Invite[]; apps: { id: string; name: string }[] };
export type ChangePersonRequest = { admin?: boolean; apps?: string[] | null };
export type CreateInviteRequest = { note: string; apps: string[] };

/**
 * The reply to POST /api/invites and /api/people/<name>/reset-password: a link to send someone.
 */
export type CreatedLink = { url: string; expiresAt: string };

/**
 * POST /api/invites/check, /check-username and /accept, from the page an invite link opens.
 */
export type CheckInviteRequest = { token: string };
export type InviteDetails = { invitedBy: string; appNames: string[] };
export type CheckUsernameRequest = { token: string; username: string };
export type UsernameCheck = { problem: string | null }; // null when it's free
export type AcceptInviteRequest = { token: string; username: string; password: string };

/**
 * POST /api/password-resets/check and /accept, from the page a password reset link opens.
 */
export type CheckPasswordResetRequest = { token: string };
export type PasswordResetDetails = { username: string };
export type AcceptPasswordResetRequest = { token: string; password: string };

/**
 * GET, POST and DELETE /api/my-calendar: whether you added your own calendar, and whether
 * everyone sees it on Family Hub. The link itself never comes back.
 */
export type MyCalendar = { isAdded: boolean; isShared: boolean; name: string };
export type SaveCalendarRequest = { link: string; isShared: boolean };

/**
 * What every failed API call answers with, in home and in the apps.
 */
export type ErrorResponse = { error: string };

/**
 * GET /api/server-status: how the computer running this server is doing. Admins only. A reading
 * that couldn't be taken is null. Sizes are in bytes.
 */
export type ServerStatus = {
  checkedAt: string; // ISO 8601
  uptimeSec: number;
  /**
   * Plain sentences about anything that needs attention. Empty when all is well.
   */
  problems: string[];
  cpu: {
    busyPercent: number; // of the whole computer, right now
    /**
     * Work waiting for the CPU over the last 15 minutes, compared to what it can do at once.
     * Over 100 means things are waiting their turn.
     */
    load15MinPercent: number;
    cores: number;
  };
  memory: { usedBytes: number; totalBytes: number; pressure: MemoryPressure; swapUsedBytes: number } | null;
  /**
   * freeBytes counts space the Mac clears by itself when something needs it.
   */
  disk: { freeBytes: number; totalBytes: number } | null;
  battery: { percent: number; pluggedIn: boolean } | null; // null on a computer without one, too
  services: ServiceStatus[];
  /**
   * AI models that are in memory now. Ollama takes one out when nobody uses it for a while.
   */
  loadedModels: string[];
  /**
   * The apps using the most memory and the most CPU, by name.
   */
  topByMemory: AppUsage[];
  topByCpu: AppUsage[];
};
export type MemoryPressure = "normal" | "high" | "critical";
export type ServiceStatus = { name: string; running: boolean; memoryBytes: number | null };
export type AppUsage = { name: string; memoryBytes: number; cpuPercent: number };
