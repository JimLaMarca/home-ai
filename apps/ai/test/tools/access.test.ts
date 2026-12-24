import assert from "node:assert/strict";
import { test } from "node:test";
import { config } from "../../config.ts";
import { toLocalTool } from "../../harness/define-tool.ts";
import type { ToolRegistry } from "../../harness/registry.ts";
import { HAIKU_SWITCH_IDS, type HaikuSwitch } from "../../shared/haiku-switches.ts";
import { CalendarReader } from "../../shared/calendar-reader.ts";
import { createCalendarTools } from "../../tools/calendar.ts";
import { JobEditor } from "../../jobs/job-editor.ts";
import { createHomeTools } from "../../tools/home-tools.ts";
import { createTools } from "../../tools/index.ts";
import { connectTools } from "./connect-tools.ts";

const calendarTools = createCalendarTools(new CalendarReader("http://127.0.0.1:1")).map(toLocalTool);
const homeTools = createHomeTools({
  readServerStatus: () => Promise.reject(new Error("not used here")),
  jobEditor: new JobEditor({ folder: "not-used", listPeople: async () => [] }),
});
const allTools = (await connectTools(createTools(config.tools))).with([...calendarTools, ...homeTools]);

const forEveryone = [
  "get_time",
  "fetch_page",
  "read_grocery_list",
  "add_grocery_items",
  "check_off_grocery_items",
  "read_weather",
  "read_weather_alerts",
];
const forKitchen = [
  "search_recipes",
  "read_recipe",
  "read_meal_plan",
  "add_to_meal_plan",
  "add_recipe_from_link",
  "edit_recipe",
];
const forFamilyHub = [
  "read_family_todos",
  "add_family_todos",
  "check_off_family_todos",
  "read_house_temperature",
  "read_calendar",
  "find_calendar_conflicts",
];
const forAdmins = [
  "list_files",
  "read_file",
  "read_sheet",
  "list_jobs",
  "add_job",
  "change_job",
  "remove_job",
  "send_job_now",
  "check_server",
];

const listFor = (admin: boolean, apps: string[]) =>
  allTools.limitToPerson({ admin, canOpenApp: (app) => apps.includes(app) }).listToolNames();
const sorted = (names: string[]) => [...names].sort();

// A new tool has to be added to one of the lists above, so who gets it is always a decision.
test("everyone gets exactly the tools they may use", () => {
  assert.deepEqual(sorted(listFor(false, [])), sorted(forEveryone));
  assert.deepEqual(sorted(listFor(false, ["kitchen"])), sorted([...forEveryone, ...forKitchen]));
  assert.deepEqual(sorted(listFor(false, ["family-hub"])), sorted([...forEveryone, ...forFamilyHub]));
  assert.deepEqual(sorted(listFor(true, [])), sorted([...forEveryone, ...forAdmins]));
  assert.deepEqual(
    sorted(allTools.listToolNames()),
    sorted([...forEveryone, ...forKitchen, ...forFamilyHub, ...forAdmins]),
  );
});

test("calling a tool you may not use fails, even if the model makes up the call", async () => {
  const limited = allTools.limitToPerson({ admin: false, canOpenApp: () => false });
  for (const name of [...forAdmins, ...forKitchen, ...forFamilyHub])
    assert.match((await limited.callTool(name, {}, AbortSignal.timeout(1000))).text, /Unknown tool/, name);
});

test("jobs only get these tools, which all just read", () => {
  assert.deepEqual(sorted(allTools.limitToJobs().listToolNames()), [
    "check_server",
    "find_calendar_conflicts",
    "read_calendar",
    "read_family_todos",
    "read_grocery_list",
    "read_house_temperature",
    "read_meal_plan",
    "read_recipe",
    "read_sheet",
    "read_weather",
    "read_weather_alerts",
    "search_recipes",
  ]);
});

// What may leave this computer. A new tool has to be added here too, unless Haiku never gets it.
test("each Haiku switch turns on exactly these tools", () => {
  const always = ["get_time"];
  const bySwitch: Record<HaikuSwitch, string[]> = {
    web: ["fetch_page"],
    food: ["read_grocery_list", "add_grocery_items", "check_off_grocery_items", ...forKitchen],
    weather: ["read_weather", "read_weather_alerts"],
    todos: ["read_family_todos", "add_family_todos", "check_off_family_todos"],
    calendars: ["read_calendar", "find_calendar_conflicts"],
    files: ["list_files", "read_file"],
    sheets: ["read_sheet"],
    rules: [],
  };
  assert.deepEqual(allTools.limitToHaiku([]).listToolNames(), always);
  for (const id of HAIKU_SWITCH_IDS)
    assert.deepEqual(sorted(allTools.limitToHaiku([id]).listToolNames()), sorted([...always, ...bySwitch[id]]), id);

  const neverForHaiku = [
    "add_job",
    "change_job",
    "check_server",
    "list_jobs",
    "read_house_temperature",
    "remove_job",
    "send_job_now",
  ];
  const everything = allTools.limitToHaiku(HAIKU_SWITCH_IDS);
  assert.deepEqual(sorted(allTools.listToolNames().filter((name) => !everything.has(name))), neverForHaiku);
});

test("everything that changes something asks first, with a clear question", () => {
  const needApproval = allTools.listToolNames().filter((name) => allTools.needsApproval(name));
  assert.deepEqual(sorted(needApproval), [
    "add_family_todos",
    "add_grocery_items",
    "add_job",
    "add_recipe_from_link",
    "add_to_meal_plan",
    "change_job",
    "check_off_family_todos",
    "check_off_grocery_items",
    "edit_recipe",
    "remove_job",
    "send_job_now",
  ]);
  for (const name of needApproval) {
    assert.match(allTools.getTitle(name), /^(Add|Check|Change|Delete|Text) .*\?$/, name);
    assert.equal(allTools.asksEveryTime(name), /job/.test(name), name);
  }
});

test("tools that take a link ask before opening one the user didn't type", () => {
  assert.deepEqual(listLinkTools(allTools), ["fetch_page", "add_recipe_from_link"]);
  for (const name of listLinkTools(allTools))
    assert.equal(allTools.getLink(name, { url: "a.com", link: "a.com" }), "a.com");
});

function listLinkTools(registry: ToolRegistry): string[] {
  return registry
    .getToolSpecs()
    .filter((spec) => /"(url|link)":/.test(JSON.stringify(spec.function.parameters)))
    .map((spec) => spec.function.name);
}
