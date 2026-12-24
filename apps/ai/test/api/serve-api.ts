import { Hono } from "hono";
import type { Identity } from "../../../../src/auth/auth.ts";
import { handleError, type HomeEnvironment } from "../../../../src/http/api.ts";

/**
 * Serves routes under /api the way home does, with whoever the x-test-user header names.
 */
export function serveApi(findPerson: (user: string) => Identity, routes: Hono<HomeEnvironment>): Hono<HomeEnvironment> {
  return new Hono<HomeEnvironment>()
    .onError(handleError)
    .use(async (context, next) => {
      context.set("requester", findPerson(context.req.header("x-test-user") ?? ""));
      await next();
    })
    .route("/api", routes);
}
