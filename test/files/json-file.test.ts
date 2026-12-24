import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { z } from "zod";
import { JsonFile } from "../../src/files/json-file.ts";

const folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-json-"));
after(() => rmSync(folder, { recursive: true, force: true }));

test("a missing file is empty, and only your account can read a saved one", () => {
  const names = new JsonFile(path.join(folder, "new", "names.json"), z.array(z.string()), []);
  assert.deepEqual(names.read(), []);
  names.save(["jim"]);
  assert.deepEqual(names.read(), ["jim"]);
  assert.equal(statSync(names.file).mode & 0o777, 0o600);
  names.delete();
  assert.deepEqual(names.read(), []);
});

test("a broken file is never treated as empty, so the next save can't wipe it", () => {
  const file = path.join(folder, "broken.json");
  const names = new JsonFile(file, z.array(z.string()), []);
  for (const content of ['["ji', '{"not": "a list"}']) {
    writeFileSync(file, content);
    assert.throws(() => names.read(), /broken\.json is broken/);
    assert.equal(readFileSync(file, "utf8"), content);
  }
});
