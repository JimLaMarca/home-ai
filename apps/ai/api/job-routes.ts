// The Jobs tab's part of the API. All of it is only for admins:
//
//   GET    /api/jobs             the jobs, and who they may text
//   POST   /api/jobs             add a job
//   PUT    /api/jobs/:name       save changes to a job
//   DELETE /api/jobs/:name       delete a job
//   POST   /api/jobs/:name/send  text it now

import { readJsonBody, sendError, sendJson } from "../../../src/http/json.ts";
import type { AppRequest } from "../../../src/http/mounted-app.ts";
import { JobError, jobFormSchema, type JobEditor } from "../jobs/job-editor.ts";
import type { JobsResponse } from "./protocol.ts";

/**
 * Answers a request for the Jobs tab. Every answer that changes something has the new list in it.
 */
export async function handleJobRequest(editor: JobEditor, appRequest: AppRequest): Promise<void> {
  const { response, requester } = appRequest;
  if (!requester.admin) return sendError(response, 403, "Only admins can use jobs.");
  try {
    const isKnownRequest = await runJobRequest(editor, appRequest);
    if (!isKnownRequest) return sendError(response, 404, "Not found");
    sendJson(response, 200, { jobs: editor.listDetails(), people: editor.peopleNames } satisfies JobsResponse);
  } catch (error) {
    if (!(error instanceof JobError)) throw error;
    sendError(response, 400, error.message);
  }
}

/**
 * @returns false if there's no such request
 * @throws JobError if the change isn't allowed
 */
async function runJobRequest(editor: JobEditor, { request, path }: AppRequest): Promise<boolean> {
  const [, , , encodedName, action, ...rest] = path.split("/"); // "/api/jobs/<name>/<action>"
  if (rest.length > 0) return false;
  const name = encodedName === undefined ? null : decodeURIComponent(encodedName);

  if (name === null && request.method === "GET") return true;
  if (name === null && request.method === "POST") {
    editor.saveForm(readForm(await readJsonBody(request)), null);
    return true;
  }
  if (name === null) return false;
  if (action === "send" && request.method === "POST") {
    editor.sendNow(name);
    return true;
  }
  if (action !== undefined) return false;
  if (request.method === "PUT") {
    editor.saveForm(readForm(await readJsonBody(request)), name);
    return true;
  }
  if (request.method === "DELETE") {
    editor.remove(name);
    return true;
  }
  return false;
}

function readForm(body: Record<string, unknown>) {
  const result = jobFormSchema.safeParse(body);
  if (result.success) return result.data;
  const field = String(result.error.issues[0]?.path[0] ?? "");
  const hints: Record<string, string> = {
    name: "Give the job a name of up to 60 characters.",
    date: "Pick a date.",
    instructions: "Say what the text should include, in up to 3,000 characters.",
    time: "Pick a time.",
    sendTo: "Pick who gets the text.",
    nextTimeOnly: "Keep each line under 300 characters, and up to 20 lines.",
  };
  throw new JobError(hints[field] ?? "Something in the job isn't filled in right.");
}
