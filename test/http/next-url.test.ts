import assert from "node:assert/strict";
import { test } from "node:test";
import { getSafeNextUrl } from "../../src/http/next-url.ts";

const HOME = "https://mac.local:4321";
const KITCHEN = "https://mac.local:9925";

test("allows pages on this server, and exact addresses of our own apps", () => {
  assert.equal(getSafeNextUrl("/ai/?tab=logs#top", HOME, [KITCHEN]), "/ai/?tab=logs#top");
  assert.equal(getSafeNextUrl(`${HOME}/ai/`, HOME, [KITCHEN]), "/ai/");
  assert.equal(getSafeNextUrl(`${KITCHEN}/recipes?page=2`, HOME, [KITCHEN]), `${KITCHEN}/recipes?page=2`);
});

test("anything that leads somewhere else goes to the home page instead", () => {
  const refused = [
    null,
    "",
    "https://evil.com/",
    "//evil.com/",
    "/\\evil.com",
    "\\\\evil.com",
    "/.//evil.com",
    "/ai/..//evil.com",
    "\t//evil.com",
    "javascript:alert(1)",
    "data:text/html,hi",
    "https://mac.local:4321@evil.com/",
    "https://someone@mac.local:9925/",
    "https://mac.local:9926/", // wrong port
    "http://mac.local:9925/", // wrong scheme
    "https://mac.local.evil.com:9925/", // look-alike
    "https://evilmac.local:9925/",
    "https://", // not an address at all
    "/login?next=/login", // would go in circles
  ];
  for (const next of refused) assert.equal(getSafeNextUrl(next, HOME, [KITCHEN]), "/", String(next));
});
