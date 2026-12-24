import type { HttpBindings } from "@hono/node-server";
import { zValidator } from "@hono/zod-validator";
import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";
import type { Identity } from "../auth/auth.ts";
import type { ErrorResponse } from "./protocol.ts";
import { RequestError } from "./request-error.ts";

const MAX_BODY_BYTES = 64 * 1024;

/**
 * What every route gets with a request: who's asking, and Node's own request and response.
 */
export type HomeEnvironment = { Bindings: HttpBindings; Variables: { requester: Identity } };

/**
 * Answers for anything a route throws, in home and in the apps.
 */
export function handleError(error: Error, context: Context): Response {
  if (error instanceof RequestError) return sendError(context, error.message, error.status);
  if (error instanceof HTTPException) return sendError(context, error.message, error.status);
  console.error(`[home] ${context.req.method} ${context.req.path}:`, error);
  return sendError(context, "Something went wrong. The server's terminal says what.", 500);
}

function sendError(context: Context, error: string, status: number): Response {
  return context.json({ error } satisfies ErrorResponse, status as ContentfulStatusCode);
}

export const limitBodySize = bodyLimit({
  maxSize: MAX_BODY_BYTES,
  onError: () => {
    throw new RequestError("That's too much to send at once.", 413);
  },
});

/**
 * Refuses a POST that isn't JSON. Browsers won't send a cross-site JSON POST (or any PUT or DELETE) without asking
 * first, and this server never says yes, so other sites can't act as you.
 */
export const requireJson: MiddlewareHandler = async (context, next) => {
  const isJson = context.req.header("content-type")?.startsWith("application/json");
  if (context.req.method === "POST" && !isJson) throw new RequestError("POST bodies must be application/json", 415);
  await next();
};

export const requireSignIn: MiddlewareHandler<HomeEnvironment> = async (context, next) => {
  const { required, user } = context.var.requester;
  if (required && !user) throw new RequestError("Not signed in", 401);
  await next();
};

/**
 * @param refusal what to tell everyone else, like "Only admins can use jobs."
 */
export function requireAdmin(refusal: string): MiddlewareHandler<HomeEnvironment> {
  return async (context, next) => {
    if (!context.var.requester.admin) throw new RequestError(refusal, 403);
    await next();
  };
}

/**
 * Checks a request's JSON body. The route gets it with context.req.valid("json").
 *
 * @param getHint a message for the person about the first thing that's wrong
 */
export function readBody<Schema extends z.ZodType>(
  schema: Schema,
  getHint: (issue: z.core.$ZodIssue) => string = ({ path, message }) =>
    path.length > 0 ? `${path.join(".")}: ${message}` : message,
) {
  return zValidator("json", schema, (result) => {
    if (!result.success) throw new RequestError(getHint(result.error.issues[0]!));
  });
}
