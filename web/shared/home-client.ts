import { hc } from "hono/client";
import type { HomeApi } from "../../src/home.ts";

/**
 * Calls home's API. The addresses, what to send and what comes back all get their types from the server's routes, so
 * a mistake here doesn't get past the type check. Wrap each call in readReply().
 */
export const homeApi = hc<HomeApi>("/api", { headers: { "content-type": "application/json" } });
