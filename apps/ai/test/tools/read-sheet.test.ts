import assert from "node:assert/strict";
import { test } from "node:test";
import { formatRows, parseSheetList } from "../../tools/read-sheet.ts";

test("reads the allowed sheets from the setting, by link or ID, with optional descriptions", () => {
  const sheets = parseSheetList(
    "Food Planner (dinners, and recipes for them)=https://docs.google.com/spreadsheets/d/abc_123-x/edit?gid=1; budget = xyz789; broken; =nothing; bad=has spaces",
  );
  assert.deepEqual(
    [...sheets],
    [
      ["food planner", { spreadsheetId: "abc_123-x", about: "dinners, and recipes for them" }],
      ["budget", { spreadsheetId: "xyz789", about: undefined }],
    ],
  );
  assert.equal(parseSheetList(undefined).size, 0);
});

test("lays out rows with row numbers, keeps the header, and skips empty rows", () => {
  const rows = [["Dinner", "Recipes"], ["Soup", "https://example.com/soup"], [], ["Salad", "The Food Lab p789"]];
  assert.equal(
    formatRows("Recipes", rows),
    "# Recipes\nRow 1 (header): Dinner | Recipes\nRow 2: Soup | https://example.com/soup\nRow 4: Salad | The Food Lab p789",
  );
});

test("search keeps only matching rows, plus the header", () => {
  const rows = [
    ["Dinner", "Recipes"],
    ["Kale Soup", "link"],
    ["Salad", "book"],
  ];
  assert.equal(
    formatRows("Recipes", rows, "SOUP"),
    "# Recipes\nRow 1 (header): Dinner | Recipes\nRow 2: Kale Soup | link",
  );
  assert.match(formatRows("Recipes", rows, "pizza"), /No rows contain "pizza"/);
  assert.equal(formatRows("Empty", []), 'The "Empty" tab is empty.');
});

test("big tabs are cut down with a hint to search", () => {
  const rows = [["Name"], ...Array.from({ length: 400 }, (_unused, index) => [`Item ${index}`])];
  assert.match(formatRows("Big", rows), /…100 more rows\. Use search/);
});
