import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { pickOldBackups } from "../../src/backups/backup-folder.ts";
import { readFingerprint, unpackFrom } from "../../src/backups/container-data.ts";
import { createKey, readKey } from "../../src/backups/key.ts";
import { lockFile, unlockFile } from "../../src/backups/lock-file.ts";
import { getNight, NightlyBackups } from "../../src/backups/nightly-backups.ts";
import { restoreBackup } from "../../src/backups/restore.ts";

const root = mkdtempSync(path.join(os.tmpdir(), "home-ai-backups-"));
after(() => rmSync(root, { recursive: true, force: true }));

/**
 * Makes a database that's still open, with its newest change only in the file next to it.
 */
function openPretendDatabase(file: string, note: string): DatabaseSync {
  const database = new DatabaseSync(file);
  database.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE note (text TEXT)");
  database.prepare("INSERT INTO note VALUES (?)").run(note);
  assert.ok(existsSync(`${file}-wal`));
  return database;
}

function readNote(file: string): unknown {
  const database = new DatabaseSync(file);
  try {
    return database.prepare("SELECT text FROM note").get()?.text;
  } finally {
    database.close();
  }
}

/**
 * A home with accounts, settings, and an app whose container is off.
 */
function makeHome(name: string) {
  const folder = path.join(root, name);
  const dataFolder = path.join(folder, "data");
  const kitchenFolder = path.join(dataFolder, "kitchen");
  const settingsFile = path.join(folder, ".env");
  mkdirSync(path.join(kitchenFolder, "recipes"), { recursive: true });
  mkdirSync(path.join(folder, "drive"));
  writeFileSync(settingsFile, "HOME_AI_PORT=1234\n", { mode: 0o600 });
  writeFileSync(path.join(dataFolder, "jobs.json"), "[]");
  writeFileSync(path.join(kitchenFolder, "recipes", "photo.webp"), "a photo");
  const kitchen = {
    appName: "Kitchen",
    containerName: "home-ai-no-such-container",
    folder: kitchenFolder,
    mountedAt: "/app/data",
  };
  return {
    folder,
    dataFolder,
    settingsFile,
    kitchenFolder,
    drive: path.join(folder, "drive", "home-ai backups"),
    sources: { dataFolder, settingsFile, containers: [kitchen] },
    databases: [
      openPretendDatabase(path.join(dataFolder, "auth.db"), "accounts"),
      openPretendDatabase(path.join(kitchenFolder, "mealie.db"), "recipes"),
    ],
  };
}

test("a backup of everything can be put back on an empty computer", async () => {
  const home = makeHome("whole");
  const backups = new NightlyBackups({
    sources: home.sources,
    places: [{ name: "the drive", folder: home.drive }],
    now: () => new Date(2027, 0, 31, 3, 5),
  });
  await backups.check();
  const [status] = backups.getStatus();
  assert.equal(status!.problem, null);
  assert.ok(status!.savedAt);
  assert.deepEqual(readdirSync(home.drive), ["home-ai-2027-01-31.backup"]);
  const file = path.join(home.drive, "home-ai-2027-01-31.backup");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!readdirSync(home.dataFolder).some((name) => name.startsWith(".backup-work")), "no unlocked copies left");
  for (const database of home.databases) database.close();

  const key = readKey(home.dataFolder)!;
  const target = { dataFolder: path.join(root, "new-mac", "data"), settingsFile: path.join(root, "new-mac", ".env") };
  assert.equal(await restoreBackup(file, key, target), null);
  assert.equal(readNote(path.join(target.dataFolder, "auth.db")), "accounts");
  assert.equal(readNote(path.join(target.dataFolder, "kitchen", "mealie.db")), "recipes");
  assert.equal(readFileSync(path.join(target.dataFolder, "kitchen", "recipes", "photo.webp"), "utf8"), "a photo");
  assert.equal(readFileSync(target.settingsFile, "utf8"), "HOME_AI_PORT=1234\n");
  assert.equal(readKey(target.dataFolder), key);
  assert.deepEqual(readdirSync(path.join(root, "new-mac")).sort(), [".env", "data"]);
});

test("restoring keeps what was there, and a wrong key changes nothing", async () => {
  const home = makeHome("replace");
  const backups = new NightlyBackups({ sources: home.sources, places: [{ name: "the drive", folder: home.drive }] });
  await backups.check();
  for (const database of home.databases) database.close();
  const [name] = readdirSync(home.drive);
  const file = path.join(home.drive, name!);
  const key = readKey(home.dataFolder)!;
  writeFileSync(path.join(home.dataFolder, "jobs.json"), "changed since");

  await assert.rejects(restoreBackup(file, "A".repeat(43), home), /doesn't open/);
  assert.equal(readFileSync(path.join(home.dataFolder, "jobs.json"), "utf8"), "changed since");

  const asideFolder = await restoreBackup(file, key, home);
  assert.equal(readFileSync(path.join(home.dataFolder, "jobs.json"), "utf8"), "[]");
  assert.equal(readFileSync(path.join(asideFolder!, "data", "jobs.json"), "utf8"), "changed since");
  assert.ok(existsSync(path.join(asideFolder!, "settings.env")));
});

test("a night without changes makes no new backup, unless you ask for one", async () => {
  const home = makeHome("unchanged");
  let now = new Date(2027, 1, 1, 3, 0);
  const options = { sources: home.sources, places: [{ name: "the drive", folder: home.drive }], now: () => now };
  const backups = new NightlyBackups(options);
  await backups.check();
  const file = path.join(home.drive, "home-ai-2027-02-01.backup");
  const { ino } = statSync(file);

  writeFileSync(path.join(home.dataFolder, "jobs.json"), "[1]");
  now = new Date(2027, 1, 2, 2, 59);
  await backups.check();
  assert.equal(statSync(file).ino, ino, "the night isn't over yet");
  now = new Date(2027, 1, 2, 3, 0);
  await backups.check();
  assert.equal(readdirSync(home.drive).length, 2);
  assert.equal(backups.getStatus()[0]!.isUnchanged, false);

  now = new Date(2027, 1, 3, 3, 0);
  const restarted = new NightlyBackups(options);
  await restarted.check();
  assert.equal(readdirSync(home.drive).length, 2, "nothing changed");
  assert.deepEqual(
    { ...restarted.getStatus()[0], savedAt: null },
    {
      name: "the drive",
      savedAt: null,
      isUnchanged: true,
      problem: null,
    },
  );
  await restarted.check(true);
  assert.ok(existsSync(path.join(home.drive, "home-ai-2027-02-03.backup")));

  now = new Date(2027, 1, 4, 3, 0);
  rmSync(path.join(home.drive, "home-ai-2027-02-03.backup"));
  await restarted.check();
  assert.ok(existsSync(path.join(home.drive, "home-ai-2027-02-04.backup")), "the last one was gone");
  for (const database of home.databases) database.close();
});

test("backups go to the cloud while the drive is away, and move to it once it's back", async (context) => {
  const home = makeHome("moving");
  const cloud = path.join(home.folder, "cloud");
  const driveFolder = path.dirname(home.drive);
  let now = new Date(2027, 1, 1, 3, 0);
  const log = context.mock.method(console, "log", () => {});
  const backups = new NightlyBackups({
    sources: home.sources,
    places: [
      { name: "the drive", folder: home.drive },
      { name: "the cloud folder", folder: cloud },
    ],
    now: () => now,
  });
  await backups.check();
  assert.deepEqual(readdirSync(home.drive), ["home-ai-2027-02-01.backup"]);
  assert.ok(!existsSync(cloud), "the drive is enough");
  assert.equal(backups.getStatus().length, 1);

  renameSync(driveFolder, `${driveFolder}-away`);
  now = new Date(2027, 1, 2, 3, 0);
  await backups.check();
  assert.deepEqual(readdirSync(cloud), ["home-ai-2027-02-02.backup"]);
  assert.match(backups.getStatus()[0]!.problem!, /Until it works again, backups go to the cloud folder/);
  assert.equal(backups.getStatus()[1]!.problem, null);
  writeFileSync(path.join(cloud, "holiday.jpg"), "not a backup");
  const original = readFileSync(path.join(cloud, "home-ai-2027-02-02.backup"));

  renameSync(`${driveFolder}-away`, driveFolder);
  await backups.check();
  assert.deepEqual(readdirSync(home.drive), ["home-ai-2027-02-01.backup", "home-ai-2027-02-02.backup"]);
  assert.deepEqual(readFileSync(path.join(home.drive, "home-ai-2027-02-02.backup")), original);
  assert.deepEqual(readdirSync(cloud), ["holiday.jpg"]);
  assert.deepEqual(
    backups.getStatus().map(({ name, problem }) => [name, problem]),
    [["the drive", null]],
  );
  const lines = log.mock.calls.map((call) => String(call.arguments[0]));
  assert.ok(lines.some((line) => /02-02\.backup is on the drive now, so it was removed from the cloud/.test(line)));
  for (const database of home.databases) database.close();
});

test("a backup that can't be moved stays in the cloud", async (context) => {
  const home = makeHome("stuck");
  const cloud = path.join(home.folder, "cloud");
  const name = "home-ai-2027-01-15.backup";
  mkdirSync(cloud);
  createKey(home.dataFolder);
  writeFileSync(path.join(cloud, name), "an older one");
  mkdirSync(path.join(home.drive, `${name}.unfinished`), { recursive: true }); // so it can't be saved there
  context.mock.method(console, "error", () => {});
  const backups = new NightlyBackups({
    sources: home.sources,
    places: [
      { name: "the drive", folder: home.drive },
      { name: "the cloud folder", folder: cloud },
    ],
    now: () => new Date(2027, 1, 1, 3, 0),
  });
  await backups.check();
  assert.equal(readFileSync(path.join(cloud, name), "utf8"), "an older one");
  assert.ok(!existsSync(path.join(home.drive, name)));
  assert.ok(existsSync(path.join(home.drive, "home-ai-2027-02-01.backup")), "tonight's still goes to the drive");
  assert.match(backups.getStatus()[0]!.problem!, /couldn't be moved/);
  for (const database of home.databases) database.close();
});

test("without its key, it asks for the old one and makes no new one", async () => {
  const home = makeHome("lost-key");
  mkdirSync(home.drive);
  writeFileSync(path.join(home.drive, "home-ai-2027-01-01.backup"), "an older one");
  const backups = new NightlyBackups({ sources: home.sources, places: [{ name: "the drive", folder: home.drive }] });
  await backups.check();
  assert.match(backups.getStatus()[0]!.problem!, /key for the backups is gone/);
  assert.equal(readKey(home.dataFolder), null);
  for (const database of home.databases) database.close();
});

test("a locked file opens only with its key, and only if nothing changed in it", async () => {
  const folder = path.join(root, "lock");
  mkdirSync(folder);
  const file = (name: string) => path.join(folder, name);
  const key = createKey(folder);
  writeFileSync(file("plain"), "secret ".repeat(50_000));
  await lockFile(file("plain"), file("locked"), key);
  assert.ok(!readFileSync(file("locked"), "latin1").includes("secret"));
  await unlockFile(file("locked"), file("opened"), key);
  assert.equal(readFileSync(file("opened"), "utf8"), readFileSync(file("plain"), "utf8"));

  const changed = readFileSync(file("locked"));
  changed[1000]! ^= 1;
  writeFileSync(file("changed"), changed);
  await assert.rejects(unlockFile(file("changed"), file("bad"), key), /damaged/);
  assert.ok(!existsSync(file("bad")));
  await assert.rejects(unlockFile(file("plain"), file("bad"), key), /isn't a backup/);
});

test("the script for containers copies a database that's in use, and no links", async () => {
  const home = makeHome("container");
  const target = path.join(root, "container-copy");
  symlinkSync(home.settingsFile, path.join(home.kitchenFolder, "a-link"));
  await unpackFrom("python3", ["-", "copy", home.kitchenFolder], target);
  assert.deepEqual(readdirSync(target).sort(), ["mealie.db", "recipes"]);
  assert.equal(readNote(path.join(target, "mealie.db")), "recipes");
  assert.equal(readFileSync(path.join(target, "recipes", "photo.webp"), "utf8"), "a photo");
  await assert.rejects(unpackFrom("python3", ["-", "copy", path.join(root, "nothing-here")], target), /python3 failed/);
  for (const database of home.databases) database.close();
});

test("the script for containers sees every change, but not what the app refreshes by itself", async () => {
  const home = makeHome("container-changes");
  const [accounts, recipes] = home.databases;
  recipes!.exec("CREATE TABLE feed (text TEXT)");
  const look = () =>
    readFingerprint("python3", ["-"], { mountedAt: home.kitchenFolder, refreshedRows: { feed: "text LIKE 'sync%'" } });
  const before = await look();
  assert.match(before, /^[0-9a-f]{64}$/);
  recipes!.exec("INSERT INTO feed VALUES ('sync 1')");
  writeFileSync(path.join(home.kitchenFolder, "mealie.log"), "a line");
  assert.equal(await look(), before);
  recipes!.exec("INSERT INTO feed VALUES ('a real one')");
  const afterRow = await look();
  assert.notEqual(afterRow, before);
  writeFileSync(path.join(home.kitchenFolder, "recipes", "photo.webp"), "another photo");
  assert.notEqual(await look(), afterRow);
  accounts!.close();
  recipes!.close();
});

test("it keeps the newest 14 and the first of each month for a year", () => {
  const files: string[] = [];
  for (let day = new Date(2026, 0, 1); day < new Date(2027, 5, 20); day.setDate(day.getDate() + 1))
    files.push(`home-ai-${getNight(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 12))}.backup`);
  const old = new Set(pickOldBackups(files));
  const kept = files.filter((file) => !old.has(file)).map((file) => file.slice(8, 18));
  assert.equal(kept.length, 12 + 14);
  assert.equal(kept[0], "2026-07-01");
  assert.deepEqual(kept.slice(-15, -13), ["2027-06-01", "2027-06-06"]);
  assert.deepEqual(pickOldBackups(files.slice(0, 3)), []);
});
