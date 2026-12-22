import assert from "node:assert/strict";
import { test } from "node:test";
import { findProblems, type Question, type ToolCallRecord } from "../../bench/checks.ts";

const question: Question = {
  id: "swap-milk",
  kind: "recipes",
  messages: ["use oat milk"],
  tools: ["search_recipes|read_recipe", "edit_recipe"],
  forbiddenTools: ["add_grocery_items"],
  answerHas: ["oat milk"],
  answerLacks: ["sorry"],
  changesHave: ["oat"],
  rubric: "",
};
const readCall: ToolCallRecord = { name: "read_recipe", args: { recipe: "Rolls" }, needsApproval: false };
const editCall: ToolCallRecord = { name: "edit_recipe", args: { replaceWith: "oat milk" }, needsApproval: true };

test("a good answer has no problems", () => {
  assert.deepEqual(findProblems(question, "Swapped in oat milk.", [readCall, editCall]), []);
});

test("claiming a change that never happened is a problem", () => {
  assert.deepEqual(findProblems(question, "Swapped in oat milk.", [readCall]), ["didn't use edit_recipe", "change lacks /oat/"]);
});

test("tools have to be used in order", () => {
  assert.deepEqual(findProblems(question, "Swapped in oat milk.", [editCall, readCall]), ["didn't use edit_recipe"]);
});

test("repeated calls, forbidden tools and empty answers are problems", () => {
  const groceryCall: ToolCallRecord = { name: "add_grocery_items", args: {}, needsApproval: true };
  const problems = findProblems(question, " ", [readCall, readCall, editCall, groceryCall]);
  assert.deepEqual(problems, ["empty answer", "used add_grocery_items", "repeated the same read_recipe call", "answer lacks /oat milk/"]);
});
