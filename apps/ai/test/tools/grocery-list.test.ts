import assert from "node:assert/strict";
import { test } from "node:test";
import { AppleReminders, type Reminder, type RunReminders } from "../../tools/shared/apple-reminders.ts";
import { cleanItems, createGroceryTools } from "../../tools/grocery-list.ts";
import * as mcp from "./connect-tools.ts";

/**
 * A pretend Reminders list that understands the reminders-cli commands the tools use, and
 * records every command so tests can check nothing unexpected ran.
 */
function makeFakeReminders(titles: string[]) {
  const items: Reminder[] = titles.map((title, index) => ({ externalId: `id-${index}`, title, isCompleted: false }));
  const commands: string[][] = [];
  const runReminders: RunReminders = async (args) => {
    commands.push(args);
    const [command, list, ...rest] = args;
    assert.equal(list, "Groceries", "always the grocery list");
    if (command === "show") {
      const includeDone = rest.includes("--include-completed");
      return JSON.stringify(items.filter((item) => includeDone || !item.isCompleted));
    }
    if (command === "add") {
      items.push({ externalId: `id-${items.length}`, title: rest.join(" "), isCompleted: false });
      return "";
    }
    if (command === "complete") {
      const item = items.find((candidate) => candidate.externalId === rest[0]);
      assert.ok(item, `complete by a real ID, got ${rest[0]}`);
      item.isCompleted = true;
      return "";
    }
    throw new Error(`unexpected command: ${args.join(" ")}`);
  };
  return { items, commands, runReminders };
}

async function callTool(runReminders: RunReminders, name: string, args: Record<string, unknown>, stopAfterMs?: number) {
  const reminders = new AppleReminders(["Groceries"], runReminders);
  return mcp.callTool(createGroceryTools("Groceries", reminders, stopAfterMs), name, args);
}

test("reads the list, leaving out checked-off items unless asked", async () => {
  const fake = makeFakeReminders(["Milk", "Eggs"]);
  fake.items[1]!.isCompleted = true;
  assert.equal((await callTool(fake.runReminders, "read_grocery_list", {})).text, "Groceries:\n- Milk");
  assert.match((await callTool(fake.runReminders, "read_grocery_list", { includeDone: true })).text, /Eggs \(done\)/);
});

test("adds new items and skips ones already on the list", async () => {
  const fake = makeFakeReminders(["Kale", "Milk"]);
  const result = await callTool(fake.runReminders, "add_grocery_items", {
    items: ["- 1 lb Italian sausage", "kale ", "Cannellini beans", "Cannellini Beans"],
  });
  assert.equal(result.text, "Added: 1 lb Italian sausage, Cannellini beans\nAlready on the list, so skipped: kale");
  assert.deepEqual(
    fake.items.map((item) => item.title),
    ["Kale", "Milk", "1 lb Italian sausage", "Cannellini beans"],
  );
});

test("accepts items sent as {name} objects, which some models do", async () => {
  const fake = makeFakeReminders([]);
  const result = await callTool(fake.runReminders, "add_grocery_items", { items: [{ name: "garlic" }, "kale"] });
  assert.equal(result.text, "Added: garlic, kale");
});

test("checks items off by ID and reports ones that aren't there", async () => {
  const fake = makeFakeReminders(["Milk", "Eggs"]);
  const result = await callTool(fake.runReminders, "check_off_grocery_items", { items: ["eggs", "Bread"] });
  assert.equal(result.text, "Checked off: Eggs\nNot on the list: Bread");
  assert.deepEqual(
    fake.commands.find((args) => args[0] === "complete"),
    ["complete", "Groceries", "id-1"],
  );
  assert.equal(fake.items[1]!.isCompleted, true);
});

test("refuses items that don't look like one grocery item", async () => {
  assert.deepEqual(cleanItems(["  - milk", "", "* Eggs", "MILK"]), ["milk", "Eggs"]);
  assert.throws(() => cleanItems(["milk\nrm -rf"]), /one grocery item/);
  assert.throws(() => cleanItems(["x".repeat(200)]), /one grocery item/);
  const fake = makeFakeReminders([]);
  const result = await callTool(fake.runReminders, "add_grocery_items", { items: ["   "] });
  assert.equal(result.ok, false);
  assert.equal(fake.commands.filter((args) => args[0] === "add").length, 0);
});

test("passes on a clear message when Reminders fails", async () => {
  const failing: RunReminders = async () => {
    throw new Error("boom");
  };
  const result = await callTool(failing, "read_grocery_list", {});
  assert.equal(result.ok, false);
  assert.match(result.text, /boom/);
});

test("when an item fails halfway, or time runs out, it says what was added", async () => {
  const fake = makeFakeReminders([]);
  const failOnEggs: RunReminders = async (args) => {
    if (args.includes("eggs")) throw new Error("boom");
    return fake.runReminders(args);
  };
  const items = ["milk", "eggs", "bread"];
  const failed = await callTool(failOnEggs, "add_grocery_items", { items });
  assert.match(failed.text, /^Added: milk\nNot added, because .*boom.*: eggs, bread$/);

  const slowReminders: RunReminders = async (args) => {
    await new Promise((resolve) => setTimeout(resolve, 60));
    return fake.runReminders(args);
  };
  const late = await callTool(slowReminders, "add_grocery_items", { items: ["ham", "rice"] }, 30);
  assert.match(late.text, /^Added: ham\nNot added, because Reminders is taking too long: rice$/);
  assert.equal((await callTool(failOnEggs, "add_grocery_items", { items: ["eggs"] })).ok, false);
});

test("Apple Reminders refuses lists that aren't allowed, and odd titles and IDs", async () => {
  const fake = makeFakeReminders(["Milk"]);
  const reminders = new AppleReminders(["Groceries"], async (args) => {
    if (args[1] !== "Groceries") throw new Error("reached reminders-cli with another list");
    return fake.runReminders(args);
  });
  await assert.rejects(reminders.readList("Work", false), /isn't allowed to use the "Work" list/);
  await assert.rejects(reminders.addReminder("Personal", "x"), /isn't allowed/);
  await assert.rejects(reminders.completeReminder("groceries", "id-0"), /isn't allowed/); // exact names only
  await assert.rejects(reminders.addReminder("Groceries", "--help"), /can't be added/);
  await assert.rejects(reminders.addReminder("Groceries", "milk\nbread"), /can't be added/);
  await assert.rejects(reminders.completeReminder("Groceries", "0"), /isn't a reminder ID/); // a position, not an ID
  assert.equal(fake.commands.length, 0, "nothing reached reminders-cli");
  assert.deepEqual(
    await new AppleReminders([], fake.runReminders).readList("Groceries", false).catch((error) => error.message),
    'home-ai isn\'t allowed to use the "Groceries" list.',
  );
});
