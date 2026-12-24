// Every tool the server offers. To add one:
//   1. Create apps/ai/tools/<name>.ts exporting a register<Name>(server) function
//      (copy get-time.ts as a template).
//   2. Add it to the list below.
//      If it changes something, give it a title: the question on the approval card.
//      If it opens a link it's given, name that input in _meta "home-ai/link-input", like fetch-page.ts does.
//   3. Add apps/ai/test/tools/<name>.test.ts for its logic.
// The harness needs no change: it discovers tools from the server at startup.
//
// Each file next to this one is one tool, except tools-server.ts, which serves them. Helpers that several tools use (like the docs
// folder check) go in ./shared/.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAddRecipeFromLink } from "./add-recipe-from-link.ts";
import { registerCalendar } from "./calendar.ts";
import { registerCheckServer } from "./check-server.ts";
import { registerEditRecipe } from "./edit-recipe.ts";
import { registerFamilyTodos } from "./family-todos.ts";
import { registerFetchPage } from "./fetch-page.ts";
import { registerGetTime } from "./get-time.ts";
import { registerGroceryList } from "./grocery-list.ts";
import { registerHouseTemperature } from "./house-temperature.ts";
import { registerJobs } from "./jobs.ts";
import { registerKitchenMealPlan } from "./kitchen-meal-plan.ts";
import { registerKitchenRecipes } from "./kitchen-recipes.ts";
import { registerListFiles } from "./list-files.ts";
import { registerReadFile } from "./read-file.ts";
import { registerReadSheet } from "./read-sheet.ts";
import { registerWeather } from "./weather.ts";

export const allTools: Array<(server: McpServer) => void> = [
  registerListFiles,
  registerReadFile,
  registerGetTime,
  registerFetchPage,
  registerReadSheet,
  registerGroceryList,
  registerKitchenRecipes,
  registerKitchenMealPlan,
  registerAddRecipeFromLink,
  registerEditRecipe,
  registerFamilyTodos,
  registerCalendar,
  registerWeather,
  registerHouseTemperature,
  registerJobs,
  registerCheckServer,
];
