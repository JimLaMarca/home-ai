import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerMcpTools, ToolRegistry } from "../../harness/registry.ts";
import { registerAddRecipeFromLink, simplifyLink } from "../../tools/add-recipe-from-link.ts";
import { registerEditRecipe } from "../../tools/edit-recipe.ts";
import { allTools } from "../../tools/index.ts";
import { registerKitchenMealPlan } from "../../tools/kitchen-meal-plan.ts";
import { registerKitchenRecipes } from "../../tools/kitchen-recipes.ts";
import { Mealie, type PlannedMeal, type Recipe } from "../../tools/shared/mealie.ts";

const NOW = new Date(2026, 11, 21, 22, 30); // Monday, December 21, late in the evening

function makeRecipe(name: string, category: string, ingredients: string[] = []): Recipe {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return {
    id: `id-${slug}`,
    slug,
    name,
    orgURL: null,
    recipeCategory: [{ id: category, name: category, slug: category.toLowerCase() }],
    recipeIngredient: ingredients.map((display) => ({ display })),
    recipeInstructions: [{ text: "Mix it." }],
    notes: [{ title: "Shopping list (Food Planner)", text: "- basil" }],
  };
}

const recipes = [
  makeRecipe("Tomato and Mozzarella Salad", "Side", ["2 tomatoes", "1 ball mozzarella"]),
  makeRecipe("Greek Salad", "Side", ["1 cucumber", "feta"]),
  makeRecipe("Chicken Tenders", "Dinner", ["1 lb chicken"]),
  makeRecipe("Lemon Chicken", "Dinner", ["4 chicken thighs"]),
];

/**
 * A pretend Mealie with four recipes. meals is its meal plan, and changes lists every request that
 * wasn't a read.
 */
const pages: Record<string, unknown> = {
  "https://food.example/pancakes": {
    name: "Pancakes",
    recipeIngredient: ["flour", "milk"],
    recipeInstructions: [{ text: "Fry." }],
  },
  "https://food.example/empty": { name: "A page", recipeIngredient: [], recipeInstructions: [] },
};
let meals: PlannedMeal[] = [];
let changes: string[] = [];
let fakeMealie: http.Server;
let mealie: Mealie;

before(async () => {
  fakeMealie = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const url = new URL(request.url!, "http://mealie");
    const send = (status: number, value: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (request.headers.authorization !== "Bearer good-token") return send(401, {});
    if (request.method !== "GET") changes.push(`${request.method} ${url.pathname}`);
    if (request.method === "GET" && url.pathname === "/api/recipes") {
      const words = url.searchParams.get("search")?.toLowerCase();
      return send(200, {
        items: recipes.filter((recipe) => !words || JSON.stringify(recipe).toLowerCase().includes(words)),
      });
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/recipes/")) {
      return send(
        200,
        recipes.find((recipe) => url.pathname.endsWith(`/${recipe.slug}`)),
      );
    }
    if (request.method === "GET" && url.pathname === "/api/households/mealplans") {
      const [from, to] = [url.searchParams.get("start_date")!, url.searchParams.get("end_date")!];
      return send(200, { items: meals.filter((meal) => meal.date >= from && meal.date <= to) });
    }
    if (request.method === "POST" && url.pathname === "/api/households/mealplans") {
      const { date, entryType, recipeId } = JSON.parse(body) as { date: string; entryType: string; recipeId: string };
      meals.push({ date, entryType, title: "", text: "", recipe: recipes.find((recipe) => recipe.id === recipeId)! });
      return send(201, {});
    }
    if (url.pathname === "/api/organizers/categories")
      return send(200, { items: [{ id: "Side", name: "Side", slug: "side" }] });
    if (url.pathname === "/api/recipes/test-scrape-url")
      return send(200, pages[(JSON.parse(body) as { url: string }).url] ?? "unable to scrape");
    if (url.pathname === "/api/recipes/create/url") {
      recipes.push({
        ...makeRecipe("Pancakes", "None", ["flour", "milk"]),
        orgURL: (JSON.parse(body) as { url: string }).url,
      });
      return send(201, "pancakes");
    }
    if (url.pathname.endsWith("/duplicate")) return send(201, { slug: "the-copy" });
    if (request.method === "PATCH") return send(200, {});
    send(404, {});
  });
  await new Promise<void>((resolve) => fakeMealie.listen(0, "127.0.0.1", resolve));
  mealie = new Mealie(`http://127.0.0.1:${(fakeMealie.address() as AddressInfo).port}`, "good-token");
});
after(() => void fakeMealie.close());
beforeEach(() => {
  meals = [];
  changes = [];
});

/**
 * Connects a client to a server with the given tools.
 */
async function connect(register: (server: McpServer) => void): Promise<Client> {
  const server = new McpServer({ name: "test", version: "0" });
  register(server);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

/**
 * Calls one of the Kitchen tools over MCP, the way the harness does.
 */
async function callTool(name: string, args: Record<string, unknown>, app: Mealie = mealie) {
  const client = await connect((server) => {
    registerKitchenRecipes(server, app);
    registerKitchenMealPlan(server, app, () => NOW);
    registerAddRecipeFromLink(server, app);
    registerEditRecipe(server, app);
  });
  try {
    const result = await client.callTool({ name, arguments: args });
    return { text: (result.content as Array<{ text: string }>)[0]!.text, isError: Boolean(result.isError) };
  } finally {
    await client.close();
  }
}

test("search forgives typos and plurals, and puts the best name first", async () => {
  const { text } = await callTool("search_recipes", { words: "tomatoes and mozzerella salad" });
  assert.match(text, /best first:\n- "Tomato and Mozzarella Salad", category: Side/);
});

test("search finds ingredients, lists every match, and can keep to a category", async () => {
  assert.match((await callTool("search_recipes", { words: "feta" })).text, /such as an ingredient:\n- "Greek Salad"/);
  const chicken = (await callTool("search_recipes", { words: "chicken" })).text;
  assert.match(chicken, /Chicken Tenders/);
  assert.match(chicken, /Lemon Chicken/);
  const sides = (await callTool("search_recipes", { category: "side" })).text;
  assert.equal(sides.split("\n").length, 3, "a heading and two sides");
  assert.match((await callTool("search_recipes", { category: "Soup" })).text, /Categories: Side, Dinner/);
});

test("search says so when there's nothing", async () => {
  assert.equal(
    (await callTool("search_recipes", { words: "beef wellington" })).text,
    'No recipe in Kitchen matches "beef wellington".',
  );
});

test("reads a recipe's ingredients, steps and notes", async () => {
  const { text } = await callTool("read_recipe", { recipe: "tomato and mozzarella salad" });
  assert.match(text, /- 2 tomatoes\n- 1 ball mozzarella/);
  assert.match(text, /1\. Mix it\./);
  assert.match(text, /Shopping list \(Food Planner\):\n- basil/);
});

test("adds a recipe to a day, once", async () => {
  const meal = { recipe: "Tomato and Mozzarella Salad", date: "2026-12-25", meal: "dinner" };
  assert.equal(
    (await callTool("add_to_meal_plan", meal)).text,
    "Added Tomato and Mozzarella Salad for dinner on Friday, December 25, 2026.\nTo buy for it: basil",
  );
  assert.match((await callTool("add_to_meal_plan", meal)).text, /already planned/);
  assert.equal(meals.length, 1);
  assert.match(
    (await callTool("add_to_meal_plan", { ...meal, recipe: "Lemon Chicken" })).text,
    /Also planned for that meal: Tomato and Mozzarella Salad/,
  );
  assert.match(
    (await callTool("read_meal_plan", { from: "2026-12-21", to: "2026-12-27" })).text,
    /Friday, December 25, 2026, dinner: Tomato/,
  );
  assert.equal(
    (await callTool("read_meal_plan", { from: "2026-12-26", to: "2026-12-26" })).text,
    "Nothing is planned for Saturday, December 26, 2026.",
  );
});

test("lists what to buy for the planned meals, using your own shopping list when there is one", async () => {
  await callTool("add_to_meal_plan", { recipe: "Greek Salad", date: "2026-12-23", meal: "side" });
  meals.push({ date: "2026-12-24", entryType: "dinner", title: "Leftovers", text: "", recipe: null });
  const { text } = await callTool("read_meal_plan", { from: "2026-12-21", to: "2026-12-27", includeIngredients: true });
  assert.match(text, /side: Greek Salad\n  To buy: basil/);
  assert.match(text, /dinner: Leftovers\n  To buy: unknown/);
});

test("a name that isn't exact changes nothing, and offers close matches", async () => {
  const { text, isError } = await callTool("add_to_meal_plan", {
    recipe: "Mozzarella Salad",
    date: "2026-12-25",
    meal: "dinner",
  });
  assert.ok(isError);
  assert.match(text, /Close matches: "Tomato and Mozzarella Salad"/);
  assert.deepEqual(changes, []);
});

test("refuses days that have passed, are too far off, or don't exist, but allows today", async () => {
  const plan = (date: string) => callTool("add_to_meal_plan", { recipe: "Greek Salad", date, meal: "dinner" });
  assert.match((await plan("2026-12-20")).text, /has passed\. Today is Monday, December 21, 2026/);
  assert.match((await plan("2027-12-25")).text, /too far ahead/);
  assert.match((await plan("2027-02-30")).text, /isn't a date/);
  assert.match((await plan("Friday")).text, /isn't a date/);
  assert.deepEqual(changes, []);
  assert.equal((await plan("2026-12-21")).isError, false);
});

test("saves a recipe from a link once, in the chosen category", async () => {
  const link = "https://food.example/pancakes";
  assert.equal(
    (await callTool("add_recipe_from_link", { link, category: "side" })).text,
    'Saved "Pancakes" in Kitchen in Side, with 2 ingredient(s) and 1 step(s).',
  );
  assert.deepEqual(changes, [
    "POST /api/recipes/test-scrape-url",
    "POST /api/recipes/create/url",
    "PATCH /api/recipes/pancakes",
  ]);
  changes = [];
  assert.match(
    (await callTool("add_recipe_from_link", { link: "https://www.food.example/pancakes/?utm_source=mail#top" })).text,
    /already in Kitchen, as "Pancakes"/,
  );
  assert.deepEqual(changes, []);
  recipes.pop();
});

test("a link without a full recipe, a wrong category or a bad address saves nothing", async () => {
  assert.match(
    (await callTool("add_recipe_from_link", { link: "https://food.example/empty" })).text,
    /nothing was saved/,
  );
  assert.match(
    (await callTool("add_recipe_from_link", { link: "https://food.example/blocked" })).text,
    /nothing was saved/,
  );
  assert.match(
    (await callTool("add_recipe_from_link", { link: "https://food.example/pancakes", category: "Soup" })).text,
    /It has: Side/,
  );
  assert.match((await callTool("add_recipe_from_link", { link: "file:///etc/passwd" })).text, /isn't a web address/);
  assert.ok(!changes.includes("POST /api/recipes/create/url"));
  assert.notEqual(simplifyLink("https://food.example/view?id=1"), simplifyLink("https://food.example/view?id=2"));
});

test("edits a recipe in place, or saves a changed copy when asked", async () => {
  const edit = { recipe: "Greek Salad", replacements: [{ find: "feta", replaceWith: "goat cheese" }] };
  assert.match(
    (await callTool("edit_recipe", edit)).text,
    /^Saved\. Greek Salad\n\nIngredient\n- feta\n\+ goat cheese/,
  );
  assert.deepEqual(changes, ["PATCH /api/recipes/greek-salad"]);
  changes = [];
  assert.match((await callTool("edit_recipe", { ...edit, saveAsCopy: true })).text, /needs a newName/);
  assert.match(
    (await callTool("edit_recipe", { ...edit, newName: "Lemon Chicken" })).text,
    /already has a recipe named/,
  );
  assert.deepEqual(changes, []);
  await callTool("edit_recipe", { ...edit, saveAsCopy: true, newName: "Goat Cheese Salad" });
  assert.deepEqual(changes, ["POST /api/recipes/greek-salad/duplicate", "PATCH /api/recipes/the-copy"]);
});

test("previews show the change without making it, and saving fails if the recipe changed since", async () => {
  const client = await connect((server) => {
    registerEditRecipe(server, mealie);
    registerAddRecipeFromLink(server, mealie);
  });
  const registry = new ToolRegistry();
  await registerMcpTools(registry, client, 1000);
  const signal = AbortSignal.timeout(5000);
  assert.deepEqual(
    registry.listToolNames(),
    ["edit_recipe", "add_recipe_from_link"],
    "the model doesn't get the previews",
  );

  const page = await registry.previewTool("add_recipe_from_link", { link: "https://food.example/pancakes" }, signal);
  assert.match(page!.text, /^Pancakes\n.*\n\nIngredients \(2\):\n• flour\n• milk$/);
  assert.equal(
    (await registry.previewTool("add_recipe_from_link", { link: "https://food.example/empty" }, signal))!.ok,
    false,
  );

  const edit = { recipe: "Greek Salad", replacements: [{ find: "feta", replaceWith: "goat cheese" }] };
  assert.ok((await registry.previewTool("edit_recipe", edit, signal))!.ok);
  assert.ok(!changes.some((change) => change.startsWith("PATCH")));
  const salad = recipes.find((recipe) => recipe.name === "Greek Salad")!;
  salad.recipeIngredient.push({ display: "extra feta" });
  assert.match((await registry.callTool("edit_recipe", edit, signal)).text, /changed by someone else/);
  assert.ok(!changes.some((change) => change.startsWith("PATCH")));
  salad.recipeIngredient.pop();
  await client.close();
});

test("explains when Kitchen is off, not connected, or refuses the token", async () => {
  assert.match(
    (await callTool("search_recipes", {}, new Mealie("http://127.0.0.1:1", "good-token"))).text,
    /isn't running/,
  );
  assert.match(
    (await callTool("search_recipes", {}, new Mealie("http://127.0.0.1:1", ""))).text,
    /isn't connected to Kitchen yet/,
  );
  const address = `http://127.0.0.1:${(fakeMealie.address() as AddressInfo).port}`;
  assert.match((await callTool("search_recipes", {}, new Mealie(address, "old-token"))).text, /no longer accepts/);
});

test("only people who can open Kitchen get its tools, and its changes need approval", async () => {
  const client = await connect((server) => allTools.forEach((register) => register(server)));
  const registry = new ToolRegistry();
  await registerMcpTools(registry, client, 1000);
  await client.close();

  const allNames = registry.listToolNames();
  const withoutKitchen = registry.limitToPerson({ admin: true, canOpenApp: (app) => app !== "kitchen" });
  const kitchenOnly = allNames.filter((name) => !withoutKitchen.listToolNames().includes(name));
  assert.deepEqual(
    kitchenOnly,
    allNames.filter((name) => /recipe|meal/.test(name)),
  );
  assert.ok(kitchenOnly.length >= 4);
  assert.deepEqual(
    registry.limitToPerson({ admin: true, canOpenApp: (app) => app === "kitchen" }).listToolNames(),
    allNames.filter((name) => !/family|house|calendar/.test(name)),
  );
  assert.ok(
    !(await withoutKitchen.callTool("search_recipes", {}, AbortSignal.timeout(1000))).ok,
    "calling it anyway fails",
  );
  const notAdmin = registry.limitToPerson({ admin: false, canOpenApp: () => true });
  assert.deepEqual(
    allNames.filter((name) => !notAdmin.listToolNames().includes(name)),
    ["list_jobs", "add_job", "change_job", "remove_job", "send_job_now", "check_server"],
    "only admins get the server check and the jobs",
  );
  assert.ok(!(await notAdmin.callTool("check_server", {}, AbortSignal.timeout(1000))).ok, "calling it anyway fails");
  const needApproval = allNames.filter((name) => registry.needsApproval(name));
  assert.deepEqual(needApproval.sort(), [
    "add_family_todos",
    "add_grocery_items",
    "add_job",
    "add_recipe_from_link",
    "add_to_meal_plan",
    "change_job",
    "check_off_grocery_items",
    "edit_recipe",
    "remove_job",
    "send_job_now",
  ]);
  for (const name of needApproval)
    assert.match(registry.getTitle(name), /^(Add|Check|Change|Delete|Text) .*\?$/, "asks a clear question");
  const takeLinks = registry
    .getToolSpecs()
    .filter((spec) => /"(url|link)":/.test(JSON.stringify(spec.function.parameters)))
    .map((spec) => spec.function.name);
  assert.deepEqual(takeLinks, ["fetch_page", "add_recipe_from_link"]);
  for (const name of takeLinks)
    assert.equal(
      registry.getLink(name, { url: "a.com", link: "a.com" }),
      "a.com",
      "asks before opening a link the user didn't type",
    );
  assert.equal(registry.getTimeoutMs("add_recipe_from_link"), 90_000);
  assert.equal(registry.getTimeoutMs("read_recipe"), undefined);
  assert.ok(!registry.needsApproval("read_recipe"));
});
