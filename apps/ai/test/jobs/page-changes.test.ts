import assert from "node:assert/strict";
import { test } from "node:test";
import { findPageChanges, type RememberedPage } from "../../jobs/page-changes.ts";

/**
 * Reads the same page a few times, with other lines each time.
 *
 * @returns what was new the last time
 */
function findNewLines(...versions: string[][]): string[] {
  let page: RememberedPage | undefined;
  let newText = "";
  for (const lines of versions)
    ({ newText, page } = findPageChanges(`# Title\n\n## Page text\n\n${lines.join("\n\n")}`, page, new Date()));
  return newText === "" ? [] : newText.split("\n");
}

test("only new lines come back, wherever they are on the page", () => {
  assert.deepEqual(findNewLines(["one", "two"]), ["one", "two"], "the first time, that's everything");
  assert.deepEqual(findNewLines(["one", "two"], ["new", "one", "also new", "two"]), ["new", "also new"]);
  assert.deepEqual(findNewLines(["one", "two"], ["one"]), [], "something going away isn't news");
});

test("a new donor keeps the amount, even if someone gave the same before", () => {
  assert.deepEqual(
    findNewLines(["Raised $50", "Pat", "$25", "Sam", "$25"], ["Raised $75", "Lee", "$25", "Pat", "$25", "Sam", "$25"]),
    ["Raised $75", "Lee", "$25"],
  );
});

test("an old post that moved, a new age or another bullet isn't new", () => {
  assert.deepEqual(findNewLines(["- Post · 2 days ago"], ["## Post · 9 days ago"]), []);
  assert.deepEqual(findNewLines(["one", "two", "three"], ["three", "one", "two"]), []);
  assert.deepEqual(
    findNewLines(
      ["about", "[Old](https://a.com/old)"],
      ["[New](https://a.com/new)", "[Old](https://a.com/old)", "about"],
    ),
    ["[New](https://a.com/new)"],
  );
});
