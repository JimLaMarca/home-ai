import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { PathError } from "../../tools/shared/file-access.ts";
import { formatListing, listFiles } from "../../tools/list-files.ts";

const base = mkdtempSync(path.join(os.tmpdir(), "home-ai-list-"));
after(() => rmSync(base, { recursive: true, force: true }));
const root = path.join(base, "docs");
mkdirSync(path.join(root, "notes", "old"), { recursive: true });
mkdirSync(path.join(base, "outside"));
writeFileSync(path.join(root, "b.md"), "bb");
writeFileSync(path.join(root, "a.md"), "a");
writeFileSync(path.join(root, ".DS_Store"), "junk");
writeFileSync(path.join(root, "notes", "todo.md"), "x".repeat(2048));
writeFileSync(path.join(root, "notes", "old", "2025.md"), "old");
writeFileSync(path.join(base, "outside", "secret.txt"), "nope");
symlinkSync(path.join(base, "outside"), path.join(root, "leak")); // folder link pointing outside
symlinkSync(path.join(root, "a.md"), path.join(root, "alias.md")); // file link staying inside
symlinkSync(root, path.join(root, "notes", "loop")); // link back to the root

const getPaths = (listing: { entries: { path: string }[] }) => listing.entries.map((entry) => entry.path);

test("lists everything inside, sorted, depth first, without hidden files", async () => {
  assert.deepEqual(getPaths(await listFiles(root)), [
    "a.md",
    "alias.md",
    "b.md",
    "notes",
    "notes/loop",
    "notes/old",
    "notes/old/2025.md",
    "notes/todo.md",
  ]);
});

test("never shows or follows links that point outside, and doesn't loop", async () => {
  const listed = getPaths(await listFiles(root));
  assert.ok(!listed.some((p) => p.startsWith("leak")));
  assert.ok(!listed.some((p) => p.includes("secret")));
  assert.ok(!listed.some((p) => p.startsWith("notes/loop/"))); // listed, not descended into
});

test("lists a subfolder, or just the top level", async () => {
  assert.deepEqual(getPaths(await listFiles(root, "notes", { recursive: false })), [
    "notes/loop",
    "notes/old",
    "notes/todo.md",
  ]);
  assert.deepEqual(getPaths(await listFiles(root, ".", { recursive: false })), ["a.md", "alias.md", "b.md", "notes"]);
});

test("rejects paths outside the folder, links out, and files", async () => {
  await assert.rejects(listFiles(root, ".."), PathError);
  await assert.rejects(listFiles(root, "/etc"), PathError);
  await assert.rejects(listFiles(root, "leak"), PathError);
  await assert.rejects(listFiles(root, "a.md"), PathError);
});

test("stops at the entry limit and says so", async () => {
  const result = await listFiles(root, ".", { maxEntries: 3 });
  assert.equal(result.entries.length, 3);
  assert.equal(result.truncated, true);
  assert.match(formatListing(result), /Listing stopped at 3 entries/);
});

test("formats sizes and counts", async () => {
  const text = formatListing(await listFiles(root, "notes"));
  assert.match(text, /notes\/todo\.md {2}\(2\.0 KB\)/);
  assert.match(text, /notes\/old\//);
  assert.match(text, /2 files, 2 folders/);
  assert.equal(formatListing({ entries: [], truncated: false }), "(no files)");
});
