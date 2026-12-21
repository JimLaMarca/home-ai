import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { saveSecret } from "../env-file.ts";

test("saves a secret, replaces it later, and leaves the rest of .env alone", () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-env-"));
  const envFile = path.join(folder, ".env");
  writeFileSync(envFile, "HOME_AI_PORT=4321", { mode: 0o644 });
  try {
    saveSecret(envFile, { name: "MY_TOKEN", value: "first", comment: "why it's here" });
    assert.equal(readFileSync(envFile, "utf8"), "HOME_AI_PORT=4321\n\n# why it's here\nMY_TOKEN=first\n");
    saveSecret(envFile, { name: "MY_TOKEN", value: "$&second", comment: "why it's here" });
    assert.equal(readFileSync(envFile, "utf8"), "HOME_AI_PORT=4321\n\n# why it's here\nMY_TOKEN=$&second\n");
    assert.equal(statSync(envFile).mode & 0o777, 0o600);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
