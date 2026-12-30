// The shapes of home's answers. Types only, since the web pages import them too.

/**
 * GET /api/auth, and the reply to POST /api/login, /api/logout and /api/logout-everywhere.
 * user is null when signed out, or when login is off (local-only with no accounts).
 */
export type AuthStatus = { required: boolean; authenticated: boolean; user: string | null; admin: boolean };

/**
 * GET /api/login-target?next=...: where to go after signing in, already checked by the server.
 */
export type LoginTarget = { url: string };

/**
 * GET /api/sign-in-options: how you can sign in at the address you're on.
 */
export type SignInOptions = { passkeys: boolean; passwords: boolean };

/**
 * GET /api/my-passkeys: the passkeys you can sign in with. You can only add one when signedInRecently. address is
 * where passkeys work, or null when you're there already.
 */
export type MyPasskeys = {
  passkeys: { id: string; name: string; createdAt: string }[];
  signedInRecently: boolean;
  address: string | null;
};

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
export type Person = {
  username: string;
  admin: boolean;
  apps: string[] | null;
  createdAt: string;
  /**
   * where jobs text them, or "" for no texts
   */
  textAddress: string;
};

/**
 * An invite nobody has used yet. The link itself is only shown once, when it's made.
 */
export type Invite = { id: string; note: string; apps: string[]; createdBy: string; expiresAt: string };

/**
 * GET /api/people: everything the admin page shows.
 */
export type PeopleList = { people: Person[]; invites: Invite[]; apps: { id: string; name: string }[] };
export type ChangePersonRequest = { admin?: boolean; apps?: string[] | null; textAddress?: string };
export type CreateInviteRequest = { note: string; apps: string[] };

/**
 * The reply to POST /api/invites and /api/people/<name>/reset-password: a link to send someone.
 */
export type CreatedLink = { url: string; expiresAt: string };

/**
 * POST /api/invites/check, /check-username and /accept, from the page an invite link opens.
 */
export type InviteDetails = { invitedBy: string; appNames: string[] };
export type UsernameCheck = { problem: string | null }; // null when it's free

/**
 * POST /api/password-resets/check and /accept, from the page a password reset link opens.
 */
export type PasswordResetDetails = { username: string };

/**
 * GET, POST and DELETE /api/my-calendar: whether you added your own calendar, and whether
 * everyone sees it on Family Hub. The link itself never comes back.
 */
export type MyCalendar = { isAdded: boolean; isShared: boolean; name: string };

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
  homeUptimeSec: number; // since home-ai was started
  macUptimeSec: number; // since the Mac was last restarted
  /**
   * Anything that needs attention. Empty when all is well.
   */
  problems: ServerProblem[];
  cpu: {
    busyPercent: number; // of the whole computer, right now
    /**
     * Work waiting for the CPU over the last 15 minutes, compared to what it can do at once.
     * Over 100 means things are waiting their turn, which is only a problem when the CPU is busy too.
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
   * The place the nightly backup goes to, and the other one if there's something about it. Empty when backups are off.
   */
  backups: BackupStatus[];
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
/**
 * @property message a plain sentence for the person
 */
export type ServerProblem = { about: "services" | "memory" | "cpu" | "disk" | "battery" | "backups"; message: string };
export type MemoryPressure = "normal" | "high" | "critical";
/**
 * @property hasLog true when GET /api/server-logs/<name> has its log
 */
export type ServiceStatus = { name: string; running: boolean; memoryBytes: number | null; hasLog?: boolean };
/**
 * GET /api/server-logs/<name>: the newest lines of an app's log, oldest first. Admins only.
 *
 * @property changedAt when the last line was written, or null if there's no log yet
 */
export type ServerLog = { lines: string[]; changedAt: string | null };
/**
 * @property name what the place is called, like "the drive"
 * @property savedAt when the newest backup there was made, or null if there's none
 * @property isUnchanged true when there was nothing new to back up since then
 * @property problem why the last try didn't work, in plain words
 */
export type BackupStatus = { name: string; savedAt: string | null; isUnchanged: boolean; problem: string | null };
export type AppUsage = { name: string; memoryBytes: number; cpuPercent: number };
