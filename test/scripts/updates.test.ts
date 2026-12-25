import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { HomeServer } from "../../scripts/home-server.ts";
import { runWithUpdates } from "../../scripts/run-with-updates.ts";
import { Updater } from "../../scripts/updater.ts";

// A pretend GitHub, and a pretend home-ai cloned from it. Its server writes down when it starts and stops.
let root = "";
let github = "";
let folder = "";
let checksPass = true;
let buildWorks = true;
let isStopping = false;
let servers: HomeServer[] = [];
let restarted: string[][] = [];

const WORKING_SERVER = `
import { appendFileSync, existsSync, readFileSync } from "node:fs";
const note = (text) => appendFileSync("events.txt", text + " " + readFileSync("dist/page.txt", "utf8") + "\\n");
note("start");
process.on("message", async () => {
  while (existsSync("busy")) await new Promise((resolve) => setTimeout(resolve, 20));
  note("stop");
  process.exit(0);
});
process.send({ ready: true, brokenApps: [] });
`;

const git = (where: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
    cwd: where,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

/**
 * Puts a new version on the pretend GitHub.
 *
 * @returns its commit
 */
function release(version: string, serverCode = WORKING_SERVER, moreFiles: Record<string, string> = {}): string {
  const files = { "version.txt": version, "server.mjs": serverCode, ...moreFiles };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(github, name)), { recursive: true });
    writeFileSync(path.join(github, name), text);
  }
  git(github, "add", "-A");
  git(github, "commit", "-q", "-m", version);
  return git(github, "rev-parse", "HEAD");
}

async function build(where: string): Promise<void> {
  if (!buildWorks) throw new Error("no internet, for this test");
  for (const name of ["node_modules", "dist"]) mkdirSync(path.join(where, name), { recursive: true });
  cpSync(path.join(where, "version.txt"), path.join(where, "dist", "page.txt"));
}

const makeUpdater = () =>
  new Updater({ folder, build, hasPassedChecks: async () => checksPass }, git(folder, "rev-parse", "HEAD"));
const readVersions = () =>
  ["version.txt", "dist/page.txt"].map((name) => readFileSync(path.join(folder, name), "utf8")).join(" ");
const readEvents = () => {
  const file = path.join(folder, "events.txt");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
};

async function waitFor(isTrue: () => boolean): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!isTrue()) {
    assert.ok(Date.now() < deadline, `took too long; so far: ${readEvents().join(", ")}`);
    await wait(20);
  }
}

function run(): Promise<number> {
  return runWithUpdates({
    startServer: () => {
      servers.push(new HomeServer(["server.mjs"], folder));
      return servers.at(-1)!;
    },
    updater: makeUpdater(),
    restartChangedApps: async (files) => void restarted.push(files),
    isStopping: () => isStopping,
    checkEveryMs: 20,
    trialMs: 300,
  });
}

beforeEach(async () => {
  root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "home-ai-updates-")));
  github = path.join(root, "github");
  folder = path.join(root, "home-ai");
  [checksPass, buildWorks, isStopping, servers, restarted] = [true, true, false, [], []];
  mkdirSync(github);
  git(github, "init", "-q", "-b", "main");
  release("one", WORKING_SERVER, { ".gitignore": "node_modules/\ndist/\n.update/\nevents.txt\nbusy\n" });
  git(root, "clone", "-q", github, folder);
  await build(folder);
});
afterEach(async () => {
  isStopping = true;
  await Promise.all(servers.map((server) => server.stop()));
  rmSync(root, { recursive: true, force: true });
});

test("a new version waits until nobody is busy, then replaces the old one", async () => {
  writeFileSync(path.join(folder, "busy"), "");
  const finished = run();
  await waitFor(() => readEvents().length === 1);
  const commit = release("two");
  await waitFor(() => existsSync(path.join(folder, ".update/new/dist/page.txt")));
  await wait(200);
  assert.equal(readVersions(), "one one", "still the old one, since someone is busy");
  rmSync(path.join(folder, "busy"));

  await waitFor(() => readEvents().length === 3 && !existsSync(path.join(folder, ".update")));
  assert.deepEqual(readEvents(), ["start one", "stop one", "start two"]);
  assert.equal(readVersions(), "two two");
  assert.equal(git(folder, "rev-parse", "HEAD"), commit);
  assert.deepEqual(restarted, [["version.txt"]]);
  assert.equal(git(folder, "worktree", "list").split("\n").length, 1);

  isStopping = true;
  await servers.at(-1)!.stop();
  await finished;
});

test("a version that doesn't start is taken back, and the next one still goes in", async () => {
  void run();
  await waitFor(() => readEvents().length === 1);
  const old = git(folder, "rev-parse", "HEAD");
  release("broken", "process.exit(3);");
  await waitFor(() => readEvents().length === 3);
  assert.deepEqual(readEvents(), ["start one", "stop one", "start one"]);
  assert.equal(readVersions(), "one one");
  assert.equal(git(folder, "rev-parse", "HEAD"), old);
  await wait(200);
  assert.equal(readEvents().length, 3, "it isn't tried again");

  release("fixed");
  await waitFor(() => readEvents().length === 5);
  assert.deepEqual(readEvents().slice(3), ["stop one", "start fixed"]);
});

test("a version that crashes soon after starting is taken back", async () => {
  void run();
  await waitFor(() => readEvents().length === 1);
  release("crashes", `${WORKING_SERVER} setTimeout(() => process.exit(5), 50);`);
  await waitFor(() => readEvents().length === 4);
  assert.deepEqual(readEvents(), ["start one", "stop one", "start crashes", "start one"]);
  assert.equal(readVersions(), "one one");
});

test("a version that breaks an app is taken back too", async () => {
  void run();
  await waitFor(() => readEvents().length === 1);
  release("broken app", WORKING_SERVER.replace("brokenApps: []", 'brokenApps: ["ai"]'));
  await waitFor(() => readEvents().at(-1) === "start one" && readEvents().length > 1);
  assert.equal(readVersions(), "one one");
});

test("the server stopping by itself ends the run", async () => {
  release("two", "process.exit(4);");
  git(folder, "pull", "-q");
  assert.equal(await run(), 4);
});

test("nothing is installed until GitHub's checks pass", async () => {
  const updater = makeUpdater();
  assert.equal(await updater.findUpdate(), null, "there's nothing new");
  const commit = release("two");
  checksPass = false;
  assert.equal(await updater.findUpdate(), null);
  checksPass = true;
  assert.equal(await updater.findUpdate(), commit);
});

test("a failed build changes nothing, and is tried again", async () => {
  const updater = makeUpdater();
  const commit = release("two");
  buildWorks = false;
  assert.equal(await updater.findUpdate(), commit);
  await assert.rejects(updater.prepare(commit), /no internet/);
  assert.equal(readVersions(), "one one");
  buildWorks = true;
  assert.equal(await updater.findUpdate(), commit);
  await updater.prepare(commit);
});

test("a folder with work of its own is left alone", async () => {
  const updater = makeUpdater();
  const commit = release("two");
  writeFileSync(path.join(folder, "version.txt"), "my change");
  await assert.rejects(updater.findUpdate(), /aren't committed/);
  git(folder, "commit", "-qam", "mine");
  await assert.rejects(updater.findUpdate(), /aren't on GitHub/);
  git(folder, "switch", "-qc", "my-branch");
  await assert.rejects(updater.findUpdate(), /branch "my-branch"/);

  // The same when it happens while an update waits: neither installing nor going back touches it.
  const mine = git(folder, "rev-parse", "HEAD");
  git(folder, "fetch", "-q");
  await updater.prepare(commit);
  await assert.rejects(updater.install(commit), /my-branch/);
  await updater.undo(commit);
  assert.equal(git(folder, "rev-parse", "HEAD"), mine);
  assert.equal(readVersions(), "my change one");
});

test("an update still goes in when someone already pulled it", async () => {
  const updater = makeUpdater();
  const commit = release("two");
  git(folder, "pull", "-q");
  assert.equal(await updater.findUpdate(), commit);
  await updater.prepare(commit);
  await updater.install(commit);
  assert.equal(readVersions(), "two two");
  await updater.undo(commit);
  assert.equal(readVersions(), "one one");
});
