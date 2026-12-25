/**
 * What `npm start` tells the home server: stop, but only once nobody is using the AI.
 */
export const STOP_WHEN_FREE = "stop-when-free";

/**
 * What the home server tells `npm start` once it's up, with the apps that couldn't start.
 */
export type ReadyMessage = { ready: true; brokenApps: string[] };
