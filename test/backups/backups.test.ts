import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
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
import { COPY_SCRIPT, unpackFrom } from "../../src/backups/container-data.ts";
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

test("one backup a night, and a missing drive doesn't stop the other place", async () => {
  const home = makeHome("nightly");
  let now = new Date(2027, 1, 1, 3, 0);
  const missingDrive = path.join("/Volumes", "home-ai no such drive", "home-ai backups");
  const backups = new NightlyBackups({
    sources: home.sources,
    places: [
      { name: "the drive", folder: missingDrive },
      { name: "the cloud folder", folder: home.drive },
    ],
    now: () => now,
  });
  await backups.check();
  assert.deepEqual(
    backups.getStatus().map(({ problem }) => problem),
    ["The drive isn't plugged in.", null],
  );
  const file = path.join(home.drive, "home-ai-2027-02-01.backup");
  const { ino } = statSync(file);
  now = new Date(2027, 1, 2, 2, 59);
  await backups.check();
  assert.equal(statSync(file).ino, ino, "it wasn't made again");
  now = new Date(2027, 1, 2, 3, 0);
  await backups.check();
  assert.equal(readdirSync(home.drive).length, 2);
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
  await unpackFrom("python3", ["-", home.kitchenFolder], target);
  assert.deepEqual(readdirSync(target).sort(), ["mealie.db", "recipes"]);
  assert.equal(readNote(path.join(target, "mealie.db")), "recipes");
  assert.equal(readFileSync(path.join(target, "recipes", "photo.webp"), "utf8"), "a photo");
  await assert.rejects(unpackFrom("python3", ["-", path.join(root, "nothing-here")], target), /python3 failed/);
  assert.ok(existsSync(COPY_SCRIPT));
  for (const database of home.databases) database.close();
});

test("it keeps the newest 14 and the first of each month for a year", () => {
  const files: string[] = [];
  for (let day = new Date(2026, 0, 1); day < new Date(2027, 5, 20); day.setDate(day.getDate() + 1))
    files.push(`/drive/home-ai-${getNight(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 12))}.backup`);
  const old = new Set(pickOldBackups(files));
  const kept = files.filter((file) => !old.has(file)).map((file) => path.basename(file).slice(8, 18));
  assert.equal(kept.length, 12 + 14);
  assert.equal(kept[0], "2026-07-01");
  assert.deepEqual(kept.slice(-15, -13), ["2027-06-01", "2027-06-06"]);
  assert.deepEqual(pickOldBackups(files.slice(0, 3)), []);
});
