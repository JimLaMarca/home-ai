import assert from "node:assert/strict";
import { test } from "node:test";
import { KnownLinks } from "../../harness/known-links.ts";

/**
 * Whether the AI may open a link right away, after the user typed this message.
 */
function isKnownAfter(message: string, link: string): boolean {
  const links = new KnownLinks();
  links.addFromMessage(message);
  return links.has(link);
}

test("links the user typed are known, however they wrote them", () => {
  for (const [message, link] of [
    ["what's on https://example.com/page?id=5", "https://example.com/page?id=5"],
    ["read example.com/page please", "https://www.example.com/page/"],
    ["Look at EXAMPLE.com.", "http://example.com"],
    ["see (https://en.wikipedia.org/wiki/Mercury_(planet)).", "https://en.wikipedia.org/wiki/Mercury_(planet)"],
    ["see (https://example.com/a), then b", "https://example.com/a"],
    ["save [this](https://example.com/cake)", "https://example.com/cake#recipe"],
  ] as const)
    assert.equal(isKnownAfter(message, link), true, `${message} -> ${link}`);
});

test("anything that could carry something extra isn't known", () => {
  const message = "read https://example.com/page";
  for (const link of [
    "https://example.com/page?events=dentist",
    "https://example.com/page/dentist",
    "https://dentist.example.com/page",
    "https://dentist@example.com/page",
    "https://example.com:8443/page",
    "https://example.com/",
    "https://evil.com/page",
    "file:///page",
    "",
  ])
    assert.equal(isKnownAfter(message, link), false, link);
  assert.equal(isKnownAfter("any good pancake recipes?", "https://example.com/"), false);
});
