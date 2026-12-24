import { Hono } from "hono";
import type { z } from "zod";
import { handleError, type HomeEnvironment, readBody, requireAdmin } from "../../../src/http/api.ts";
import { RequestError } from "../../../src/http/request-error.ts";
import { JobError, jobFormSchema, type JobEditor } from "../jobs/job-editor.ts";
import type { JobsResponse } from "./protocol.ts";

const HINTS: Record<string, string> = {
  name: "Give the job a name of up to 60 characters.",
  date: "Pick a date.",
  instructions: "Say what the text should include, in up to 3,000 characters.",
  time: "Pick a time.",
  sendTo: "Pick who gets the text.",
  nextTimeOnly: "Keep each line under 300 characters, and up to 20 lines.",
};

const getHint = ({ path }: z.core.$ZodIssue) => HINTS[String(path[0])] ?? "Something in the job isn't filled in right.";

/**
 * The Jobs tab. All of it is only for admins, and every answer has the whole list in it.
 */
export function createJobRoutes(editor: JobEditor) {
  const listJobs = async (): Promise<JobsResponse> => ({
    jobs: await editor.listDetails(),
    people: await editor.listPeopleNames(),
  });

  return new Hono<HomeEnvironment>()
    .onError((error, context) =>
      handleError(error instanceof JobError ? new RequestError(error.message) : error, context),
    )
    .use(requireAdmin("Only admins can use jobs."))
    .get("/", async (context) => context.json(await listJobs()))
    .post("/", readBody(jobFormSchema, getHint), async (context) => {
      await editor.saveForm(context.req.valid("json"), null);
      return context.json(await listJobs());
    })
    .put("/:name", readBody(jobFormSchema, getHint), async (context) => {
      await editor.saveForm(context.req.valid("json"), context.req.param("name"));
      return context.json(await listJobs());
    })
    .delete("/:name", async (context) => {
      editor.remove(context.req.param("name"));
      return context.json(await listJobs());
    })
    .post("/:name/send", async (context) => {
      await editor.sendNow(context.req.param("name"));
      return context.json(await listJobs());
    });
}
