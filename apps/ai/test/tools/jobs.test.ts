import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ToolRegistry } from "../../harness/registry.ts";
import { JobStore, ProgressStore } from "../../jobs/job-files.ts";
import { JobEditor } from "../../jobs/job-editor.ts";
import { listSamplePeople } from "../jobs/sample-people.ts";
import { createJobTools } from "../../tools/jobs.ts";
import { connectTools } from "./connect-tools.ts";

const folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-job-tools-"));
let registry: ToolRegistry;
const store = new JobStore(folder);
const signal = new AbortController().signal;
const weekend = {
  name: "Weekend dinners",
  days: ["Friday"],
  time: "17:00",
  instructions: "What's for dinner this weekend\nThen the weather",
  send_to: ["jim"],
};

before(async () => {
  registry = await connectTools(createJobTools(new JobEditor({ folder, listPeople: listSamplePeople })));
});
after(() => rmSync(folder, { recursive: true, force: true }));

test("add, change, list and delete a job", async () => {
  const preview = await registry.previewTool("add_job", weekend, signal);
  assert.match(preview!.text, /\+ When: Every Friday at 5:00 PM/);
  assert.equal(store.list().length, 0, "a preview changes nothing");
  assert.ok((await registry.callTool("add_job", weekend, signal)).ok);
  assert.deepEqual(store.list()[0]!.sendTo, ["Jim"]);

  const change = {
    job: "weekend dinners",
    instructions: "What's for dinner this weekend\nThe grocery list\nThen the weather",
    add_next_time_only: ["Buy wine"],
    time: "16:30",
  };
  const changePreview = await registry.previewTool("change_job", change, signal);
  assert.equal(
    changePreview!.text,
    "- When: Every Friday at 5:00 PM\n+ When: Every Friday at 4:30 PM\n+ The grocery list\n+ Next time only: Buy wine",
  );
  await registry.callTool("change_job", change, signal);
  assert.match((await registry.callTool("list_jobs", {}, signal)).text, /Next time only: Buy wine/);

  new ProgressStore(folder).save("Weekend dinners", {
    sendTime: 1,
    sentTo: ["Jim"],
    tries: 1,
    lastTryAt: 1,
    notesUsedUntil: Date.now() + 1,
  });
  assert.doesNotMatch((await registry.callTool("list_jobs", {}, signal)).text, /Buy wine/, "used up once it's sent");

  await registry.callTool("change_job", { job: "Weekend dinners", date: "2099-01-02", new_name: "Dinners" }, signal);
  assert.deepEqual(
    store.list().map((job) => [job.name, job.days.length, job.date]),
    [["Dinners", 0, "2099-01-02"]],
  );
  await registry.callTool("remove_job", { job: "Dinners" }, signal);
  assert.equal(store.list().length, 0);
});

test("the card points out new links, since the job opens them by itself", async () => {
  const withLink = { ...weekend, name: "News", instructions: "What's new on https://blog.example.com?" };
  assert.match((await registry.previewTool("add_job", withLink, signal))!.text, /New links\..*\n• https:\/\/blog/);
  await registry.callTool("add_job", withLink, signal);
  const change = (instructions: string) =>
    registry.previewTool("change_job", { job: "News", instructions }, signal).then((preview) => preview!.text);
  assert.doesNotMatch(await change("Anything on https://blog.example.com?"), /New links/, "it had that one already");
  assert.match(await change("Read evil.example.org/x"), /New links\..*\n• evil\.example\.org\/x/);
  await registry.callTool("remove_job", { job: "News" }, signal);
});

test("changing only the order shows the new order", async () => {
  await registry.callTool("add_job", weekend, signal);
  const change = { job: "Weekend dinners", instructions: "Then the weather\nWhat's for dinner this weekend" };
  assert.match(
    (await registry.previewTool("change_job", change, signal))!.text,
    /^The new order:[\s\S]*Then the weather\nWhat's for dinner/,
  );
  await registry.callTool("remove_job", { job: "Weekend dinners" }, signal);
});

test("changing who gets it, or when, never sends today's text again", async () => {
  await registry.callTool("add_job", weekend, signal);
  store.save({ ...store.list()[0]!, scheduledAt: 5, sendNowAt: 6 });
  await registry.callTool("change_job", { job: "Weekend dinners", send_to: ["Jim", "Dani"] }, signal);
  const job = store.list()[0]!;
  assert.ok(job.scheduledAt > 5);
  assert.equal(job.sendNowAt, undefined);
  await registry.callTool("send_job_now", { job: "Weekend dinners" }, signal);
  assert.ok(store.list()[0]!.sendNowAt! > 0);
});

test("mistakes are explained before the user is asked to approve anything", async () => {
  const explain = async (name: string, input: Record<string, unknown>) => {
    const result = (await registry.previewTool(name, input, signal))!;
    assert.equal(result.ok, false);
    return result.text;
  };
  assert.match(await explain("add_job", { ...weekend, name: "Other", send_to: ["Grandma"] }), /Grandma isn't set up/);
  assert.match(await explain("add_job", weekend), /already a job/);
  assert.match(await explain("add_job", { ...weekend, name: "Other", days: [] }), /at least one day, or a date/);
  assert.match(await explain("add_job", { ...weekend, name: "Other", days: [], date: "2020-01-01" }), /already passed/);
  assert.match(
    await explain("change_job", { job: "Weekend dinners", remove_next_time_only: ["Sports"] }),
    /"Sports" isn't/,
  );
  assert.match(await explain("change_job", { job: "Weekend dinners", time: "17:00" }), /Nothing would change/);
  assert.match(await explain("remove_job", { job: "Nope" }), /The jobs are: "Weekend dinners"/);
  await explain("add_job", { ...weekend, name: "Other", time: "7am" });
});
