import assert from "node:assert/strict";
import { test } from "node:test";
import { getGitHubName, havePassed } from "../../scripts/github-checks.ts";

test("only a version whose checks all passed counts", () => {
  const passed = { status: "completed", conclusion: "success" };
  assert.equal(havePassed([passed, { status: "completed", conclusion: "skipped" }]), true);
  assert.equal(havePassed([]), false, "no checks at all");
  assert.equal(havePassed([passed, { status: "in_progress", conclusion: null }]), false);
  for (const conclusion of ["failure", "cancelled", "timed_out", "action_required", null])
    assert.equal(havePassed([passed, { status: "completed", conclusion }]), false, String(conclusion));
});

test("the repository's name comes from its address, and only for GitHub", () => {
  assert.equal(getGitHubName("https://github.com/someone/home-ai.git"), "someone/home-ai");
  assert.equal(getGitHubName("git@github.com:someone/home-ai.git"), "someone/home-ai");
  assert.equal(getGitHubName("https://github.com/someone/home-ai"), "someone/home-ai");
  for (const address of [
    "",
    "/some/folder",
    "https://github.com.example.com/a/b",
    "https://example.com/github.com/a/b",
  ])
    assert.equal(getGitHubName(address), null, address);
});
