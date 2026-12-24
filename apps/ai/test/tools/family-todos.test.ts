import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ToolRegistry, registerMcpTools } from "../../harness/registry.ts";
import { buildTitle, registerFamilyTodos } from "../../tools/family-todos.ts";
import { FamilyHub } from "../../tools/shared/family-hub.ts";

/**
 * A pretend Family Hub that keeps its to-dos in memory.
 */
class FakeFamilyHub extends FamilyHub {
  titles: string[];
  constructor(titles: string[] = []) {
    super("http://127.0.0.1:1");
    this.titles = titles;
  }
  override async listTodos(): Promise<string[]> {
    return [...this.titles];
  }
  override async addTodo(title: string): Promise<void> {
    this.titles.push(title);
  }
}

async function connectRegistry(familyHub: FamilyHub): Promise<ToolRegistry> {
  const server = new McpServer({ name: "test", version: "0" });
  registerFamilyTodos(server, familyHub);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const registry = new ToolRegistry();
  await registerMcpTools(registry, client, 5000);
  return registry;
}

const signal = new AbortController().signal;

test("the card shows exactly what gets added, and showing it adds nothing", async () => {
  const hub = new FakeFamilyHub();
  const registry = await connectRegistry(hub);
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
  const registry = await connectRegistry(hub);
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

test("a to-do has to be one short line with a person and a task", () => {
  assert.throws(() => buildTitle({ person: " ", task: "wash" }), /person and a task/);
  assert.throws(() => buildTitle({ person: "Jim", task: "wash\nthe car" }), /one short line/);
  assert.throws(() => buildTitle({ person: "Jim", task: "x".repeat(120) }), /one short line/);
});

test("only people who can open Family Hub get the tools", async () => {
  const registry = await connectRegistry(new FakeFamilyHub());
  const limited = registry.limitToPerson({ admin: true, canOpenApp: (app) => app !== "family-hub" });
  assert.deepEqual(limited.listToolNames(), []);
  assert.deepEqual(
    registry.listToolNames(),
    ["read_family_todos", "add_family_todos"],
    "the preview isn't a tool of its own",
  );
});

test("when Family Hub is off, the reply says so", async () => {
  const registry = await connectRegistry(new FamilyHub("http://127.0.0.1:1"));
  const reply = await registry.callTool("read_family_todos", {}, signal);
  assert.equal(reply.ok, false);
  assert.match(reply.text, /isn't running/);
});
