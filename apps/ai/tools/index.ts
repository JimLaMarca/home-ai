import type { ToolSettings } from "../config.ts";
import type { ToolDefinition } from "../harness/define-tool.ts";
import { WeatherReader } from "../shared/weather-reader.ts";
import { createAddRecipeTool } from "./add-recipe-from-link.ts";
import { createCheckServerTool } from "./check-server.ts";
import { createEditRecipeTool } from "./edit-recipe.ts";
import { createFamilyTodoTools } from "./family-todos.ts";
import { createFetchPageTool } from "./fetch-page.ts";
import { createGetTimeTool } from "./get-time.ts";
import { createGroceryTools } from "./grocery-list.ts";
import { createHouseTemperatureTool } from "./house-temperature.ts";
import { createJobTools } from "./jobs.ts";
import { createMealPlanTools } from "./kitchen-meal-plan.ts";
import { createRecipeTools } from "./kitchen-recipes.ts";
import { createListFilesTool } from "./list-files.ts";
import { createReadFileTool } from "./read-file.ts";
import { createReadSheetTool } from "./read-sheet.ts";
import { AppleReminders, parseAllowedLists } from "./shared/apple-reminders.ts";
import { FamilyHub } from "./shared/family-hub.ts";
import { Mealie } from "./shared/mealie.ts";
import { createWeatherTools } from "./weather.ts";

/**
 * Every tool in the tool server. To add one, copy get-time.ts, fill in who may use it, and add it here. Set its
 * jobLabel if jobs may use it too. Nothing else needs to change.
 *
 * The calendar tools aren't here (see calendar.ts): they need to know who's asking, and this program also reads
 * web pages, so it never gets people's private calendar links.
 */
export function createTools(settings: ToolSettings): ToolDefinition[] {
  const mealie = new Mealie(settings.mealieUrl, settings.kitchenToken);
  const familyHub = new FamilyHub(settings.familyHubUrl);
  // The grocery list has to be one of the allowed lists too. Naming it isn't enough.
  const reminders = new AppleReminders(parseAllowedLists(settings.remindersLists));
  return [
    createListFilesTool(settings.docsRoot),
    createReadFileTool(settings.docsRoot, settings.maxResultCharacters),
    createGetTimeTool(),
    createFetchPageTool(settings.maxResultCharacters),
    createReadSheetTool(settings),
    ...createGroceryTools(settings.groceryList, reminders),
    ...createRecipeTools(mealie),
    ...createMealPlanTools(mealie),
    createAddRecipeTool(mealie),
    createEditRecipeTool(mealie),
    ...createFamilyTodoTools(familyHub),
    createHouseTemperatureTool(familyHub),
    ...createWeatherTools(new WeatherReader({ location: settings.weatherLocation })),
    ...createJobTools({ folder: settings.jobsFolder, peopleNames: settings.textNames }),
    createCheckServerTool(settings),
  ];
}
