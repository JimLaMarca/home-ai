import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { handleJobRequest } from "../../api/job-routes.ts";
import type { JobsResponse } from "../../api/protocol.ts";
import { JobEditor } from "../../jobs/job-editor.ts";
import { JobStore, ProgressStore } from "../../jobs/job-files.ts";

const folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-job-routes-"));
const store = new JobStore(folder);
const form = {
  name: "Weekly / briefing",
  days: ["Monday"],
  date: null as string | null,
  time: "07:00",
  instructions: "My calendar",
  nextTimeOnly: ["Plumber"],
  sendTo: ["Jim"],
};
let server: http.Server;
let url = "";
let isAdmin = true;

before(async () => {
  const editor = new JobEditor({ folder, peopleNames: ["Jim", "Dani"] });
  server = http.createServer((request, response) => {
    void handleJobRequest(editor, {
      request,
      response,
      path: request.url!,
      requester: { user: "jim", admin: isAdmin, apps: [] } as never,
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/jobs`;
});
after(() => {
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

async function send(method: string, address = "", body?: unknown) {
  const response = await fetch(url + address, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: (await response.json()) as JobsResponse & { error?: string } };
}
const jobAddress = `/${encodeURIComponent(form.name)}`;

test("add, change, send and delete a job", async () => {
  const added = await send("POST", "", form);
  assert.equal(added.status, 200);
  assert.deepEqual(added.body.people, ["Jim", "Dani"]);
  assert.ok(added.body.jobs[0]!.nextSendAt! > Date.now());
  assert.equal(new Date(added.body.jobs[0]!.nextSendAt!).getDay(), 1);

  const note = store.list()[0]!.nextTimeOnly[0]!;
  await send("PUT", jobAddress, { ...form, nextTimeOnly: ["Plumber", "Trash day"], sendTo: ["Jim", "Dani"] });
  const saved = store.list()[0]!;
  assert.deepEqual(saved.nextTimeOnly[0], note, "a note you didn't touch stays as it was");
  assert.deepEqual(saved.sendTo, ["Jim", "Dani"]);

  assert.equal((await send("POST", `${jobAddress}/send`)).status, 200);
  assert.ok(store.list()[0]!.sendNowAt);
  new ProgressStore(folder).save(form.name, {
    sendTime: 1,
    sentTo: ["Jim"],
    tries: 1,
    lastTryAt: 1,
    notesUsedUntil: Date.now() + 1,
  });
  const listed = await send("GET");
  assert.deepEqual(listed.body.jobs[0]!.nextTimeOnly, [], "used up once it's sent");
  assert.ok(listed.body.jobs[0]!.lastSentAt);

  assert.deepEqual((await send("DELETE", jobAddress)).body.jobs, []);
});

test("a job can go out once, on a date", async () => {
  const once = { ...form, name: "Once", days: [], date: "2099-01-02" };
  const [job] = (await send("POST", "", once)).body.jobs;
  assert.equal(job!.nextSendAt, new Date(2099, 0, 2, 7).getTime());
  const [weekly] = (await send("PUT", "/Once", { ...once, days: ["Friday"], date: null })).body.jobs;
  assert.deepEqual([weekly!.days, weekly!.date], [["Friday"], null]);
  await send("DELETE", "/Once");
});

test("mistakes come back in plain words, and nothing is saved", async () => {
  await send("POST", "", form);
  for (const [change, message] of [
    [{ name: "Other", days: [] }, /at least one day/],
    [{ name: "Other", time: "" }, /Pick a time/],
    [{ name: "Other", days: [], date: "" }, /Pick a date/],
    [{ name: "Other", date: "2099-01-01" }, /not both/],
    [{ name: "Other", days: [], date: "2020-01-01" }, /already passed/],
    [{ name: "Other", sendTo: [] }, /who gets the text/],
    [{ name: "Other", sendTo: ["Stranger"] }, /isn't set up to get texts/],
    [{ name: "Other", instructions: " " }, /should include/],
    [{}, /already a job/],
  ] as const) {
    const reply = await send("POST", "", { ...form, ...change });
    assert.equal(reply.status, 400);
    assert.match(reply.body.error!, message);
  }
  assert.equal((await send("DELETE", "/Nope")).status, 400);
  assert.equal(store.list().length, 1);
});

test("people who aren't admins can't see or do anything here", async () => {
  isAdmin = false;
  for (const [method, address] of [
    ["GET", ""],
    ["POST", ""],
    ["PUT", jobAddress],
    ["DELETE", jobAddress],
    ["POST", `${jobAddress}/send`],
  ] as const) {
    const reply = await send(method, address, method === "GET" ? undefined : form);
    assert.equal(reply.status, 403, `${method} ${address}`);
    assert.equal(reply.body.jobs, undefined);
  }
  isAdmin = true;
  assert.equal(store.list().length, 1);
});
