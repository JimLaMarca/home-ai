import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { createReadFileTool, cutPart } from "../../tools/read-file.ts";
import { callTool } from "./connect-tools.ts";

const root = mkdtempSync(path.join(os.tmpdir(), "home-ai-read-"));
after(() => rmSync(root, { recursive: true, force: true }));

test("a long file comes in parts that add up to the whole file", () => {
  const text = Array.from({ length: 50 }, (_, index) => `Line ${index}\n`).join("");
  let position = 0;
  let together = "";
  while (position < text.length) {
    const part = cutPart(text, position, 100);
    const next = /startAt (\d+)\.\)$/.exec(part);
    together += next ? part.slice(0, part.indexOf("\n\n(There's more.")) : part;
    position = next ? Number(next[1]) : text.length;
  }
  assert.equal(together, text);
  assert.match(cutPart(text, text.length, 100), /past the end/);
  assert.equal(cutPart("", 0, 100), "");
});

test("reads files in the docs folder, and nothing outside it", async () => {
  writeFileSync(path.join(root, "note.md"), "hello");
  const tools = [createReadFileTool(root, 100)];
  assert.deepEqual(await callTool(tools, "read_file", { path: "note.md" }), { ok: true, text: "hello" });
  for (const wrong of ["/etc/passwd", "../../etc/passwd", "nope.md"])
    assert.equal((await callTool(tools, "read_file", { path: wrong })).ok, false, wrong);
});
