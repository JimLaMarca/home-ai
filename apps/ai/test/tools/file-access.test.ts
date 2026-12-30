import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { PathError, resolveInsideRoot } from "../../tools/shared/file-access.ts";

const base = mkdtempSync(path.join(os.tmpdir(), "home-ai-"));
after(() => rmSync(base, { recursive: true, force: true }));
const root = path.join(base, "docs");
mkdirSync(path.join(root, "sub"), { recursive: true });
writeFileSync(path.join(root, "a.md"), "hello");
writeFileSync(path.join(root, "sub", "b.md"), "nested");
writeFileSync(path.join(base, "secret.txt"), "nope");
symlinkSync(path.join(base, "secret.txt"), path.join(root, "escape.txt"));
symlinkSync(path.join(root, "a.md"), path.join(root, "alias.md"));

const denied = (p: string) => assert.rejects(resolveInsideRoot(root, p), PathError);

test("allows files inside the root", async () => {
  assert.match(await resolveInsideRoot(root, "a.md"), /a\.md$/);
  assert.match(await resolveInsideRoot(root, "sub/b.md"), /b\.md$/);
  assert.match(await resolveInsideRoot(root, "./sub/../a.md"), /a\.md$/);
  assert.match(await resolveInsideRoot(root, path.join(root, "a.md")), /a\.md$/);
});

test("allows symlinks that stay inside", async () => {
  assert.match(await resolveInsideRoot(root, "alias.md"), /a\.md$/);
});

test("rejects traversal, absolute paths and look-alike siblings", async () => {
  await denied("../secret.txt");
  await denied("sub/../../secret.txt");
  await denied(path.join(base, "secret.txt"));
  await denied("/etc/passwd");
  await denied("../docs-evil/x");
  await denied("~/.ssh/id_rsa");
});

test("rejects symlinks that point outside", async () => {
  await denied("escape.txt");
});

test("rejects missing files and null bytes", async () => {
  await denied("missing.md");
  await denied("a.md\0.txt");
});
