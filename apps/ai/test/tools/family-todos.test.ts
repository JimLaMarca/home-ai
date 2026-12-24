import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTitle, createFamilyTodoTools } from "../../tools/family-todos.ts";
import { FamilyHub, type Todo } from "../../tools/shared/family-hub.ts";
import { connectTools } from "./connect-tools.ts";

/**
 * A pretend Family Hub that keeps its to-dos in memory.
 */
class FakeFamilyHub extends FamilyHub {
  titles: string[];
  checkedOff: string[] = [];
  constructor(titles: string[] = []) {
    super("http://127.0.0.1:1");
    this.titles = titles;
  }
  override async listTodos(): Promise<Todo[]> {
    return this.titles.map((title, id) => ({ id, title, when: title.startsWith("Later") ? "later" : "now" }));
  }
  override async addTodo(title: string): Promise<void> {
    this.titles.push(title);
  }
  override async completeTodo(id: number): Promise<void> {
    this.checkedOff.push(this.titles[id]!);
  }
}

const signal = new AbortController().signal;

test("the card shows exactly what gets added, and showing it adds nothing", async () => {
  const hub = new FakeFamilyHub();
  const registry = await connectTools(createFamilyTodoTools(hub));
  const request = {
    todos: [
      { person: "jim", task: "wash the car" },
      { person: "Dani", task: "Pay the electric bill" },
      { person: "everyone", task: "clean up" },
    ],
  };
  assert.equal(registry.needsApproval("add_family_todos"), true);
  assert.equal(
    (await registry.previewTool("add_family_todos", request, signal))!.text,
    "+ Jim: Wash the car\n+ Dani: Pay the electric bill\n+ Clean up",
  );
  assert.deepEqual(hub.titles, []);
  await registry.callTool("add_family_todos", request, signal);
  assert.deepEqual(hub.titles, ["Jim: Wash the car", "Dani: Pay the electric bill", "Clean up"]);
});

test("to-dos already on the list are skipped, and nothing new means nothing to approve", async () => {
  const hub = new FakeFamilyHub(["Jim: Wash the car"]);
  const registry = await connectTools(createFamilyTodoTools(hub));
  const again = { person: "Jim", task: "wash the car" };
  assert.equal((await registry.previewTool("add_family_todos", { todos: [again] }, signal))!.ok, false);
  const reply = await registry.callTool(
    "add_family_todos",
    { todos: [again, { person: "Dani", task: "wash the car" }] },
    signal,
  );
  assert.match(reply.text, /skipped: Jim: Wash the car/);
  assert.deepEqual(hub.titles, ["Jim: Wash the car", "Dani: Wash the car"]);
});

test("checks off only what the card showed, and showing it checks off nothing", async () => {
  const hub = new FakeFamilyHub(["Jim: Wash the car", "Dani: Wash the car", "Later: Paint", "Clean up"]);
  const registry = await connectTools(createFamilyTodoTools(hub));
  const request = { todos: ["jim: wash the car", "- Later: Paint (later)", "everyone: Clean up", "Jim: Fly a kite"] };
  assert.equal(registry.needsApproval("check_off_family_todos"), true);
  assert.equal(
    (await registry.previewTool("check_off_family_todos", request, signal))!.text,
    "- Jim: Wash the car\n- Later: Paint\n- Clean up",
  );
  assert.deepEqual(hub.checkedOff, []);
  const reply = await registry.callTool("check_off_family_todos", request, signal);
  assert.equal(reply.text, "Checked off: Jim: Wash the car; Later: Paint; Clean up\nNot on the list: Jim: Fly a kite");
  assert.deepEqual(hub.checkedOff, ["Jim: Wash the car", "Later: Paint", "Clean up"]);
});

test("a to-do without its name in front isn't guessed, and the reply says what's on the list", async () => {
  const hub = new FakeFamilyHub(["Jim: Wash the car", "Dani: Wash the car"]);
  const registry = await connectTools(createFamilyTodoTools(hub));
  const reply = (await registry.previewTool("check_off_family_todos", { todos: ["Wash the car"] }, signal))!;
  assert.equal(reply.ok, false);
  assert.match(reply.text, /The list has: Jim: Wash the car; Dani: Wash the car/);
});

test("when checking off stops halfway, the reply says what's done and what isn't", async () => {
  const hub = new FakeFamilyHub(["Jim: Wash the car", "Clean up"]);
  const completeTodo = hub.completeTodo.bind(hub);
  hub.completeTodo = async (id) => {
    if (id === 1) throw new Error("Family Hub stopped");
    await completeTodo(id);
  };
  const registry = await connectTools(createFamilyTodoTools(hub));
  const reply = await registry.callTool("check_off_family_todos", { todos: hub.titles }, signal);
  assert.equal(reply.ok, false);
  assert.match(reply.text, /^Checked off: Jim: Wash the car\nNot checked off: Clean up\. Family Hub stopped/);
});

test("a to-do has to be one short line with a person and a task", () => {
  assert.throws(() => buildTitle({ person: " ", task: "wash" }), /person and a task/);
  assert.throws(() => buildTitle({ person: "Jim", task: "wash\nthe car" }), /one short line/);
  assert.throws(() => buildTitle({ person: "Jim", task: "x".repeat(120) }), /one short line/);
});

test("reads what's left, for everyone or one person, and names what it found without whose it is", async () => {
  const registry = await connectTools(
    createFamilyTodoTools(new FakeFamilyHub(["Jim: Wash the car", "Later: Paint", "Clean up"])),
  );
  assert.deepEqual(await registry.callTool("read_family_todos", {}, signal), {
    ok: true,
    text: "- Jim: Wash the car\n- Later: Paint (later)\n- Clean up",
    found: ["Wash the car", "Paint", "Clean up"],
  });
  assert.equal((await registry.callTool("read_family_todos", { search: "JIM" }, signal)).text, "- Jim: Wash the car");
  assert.match((await registry.callTool("read_family_todos", { search: "dani" }, signal)).text, /nothing on.*"dani"/);
});

test("when Family Hub is off, the reply says so", async () => {
  const registry = await connectTools(createFamilyTodoTools(new FamilyHub("http://127.0.0.1:1")));
  const reply = await registry.callTool("read_family_todos", {}, signal);
  assert.equal(reply.ok, false);
  assert.match(reply.text, /isn't running/);
});
