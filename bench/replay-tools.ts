import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ToolRegistry, type Tool, type ToolResult } from "../apps/ai/harness/registry.ts";

/**
 * A pretend grocery list. The real one is never read or changed.
 */
const PRETEND_GROCERIES = "Groceries:\n- Milk\n- Eggs\n- Paper towels\n- Coffee beans\n- Bananas";

/**
 * The same tools as production, but safe to run over and over:
 *   - Tools that look something up run for real the first time. After that, the saved result is
 *     used, so every model gets the same thing.
 *   - Tools that change something never run. They say it worked, in the words the real one uses.
 *
 * @param recordingsFile where the results are saved
 * @param canVisit whether a web page may be downloaded, so a model's made-up link goes nowhere
 */
export function makeReplayTools(real: ToolRegistry, recordingsFile: string, canVisit: (url: string) => boolean): ToolRegistry {
  const recordings = readRecordings(recordingsFile);
  const replayOrRecord = async (kind: string, name: string, args: Record<string, unknown>, run: () => Promise<ToolResult | null>) => {
    const key = `${kind} ${name} ${JSON.stringify(sortKeys(args))}`;
    if (!(key in recordings)) {
      recordings[key] = await run();
      mkdirSync(path.dirname(recordingsFile), { recursive: true });
      writeFileSync(recordingsFile, JSON.stringify(recordings, null, 1));
    }
    return recordings[key]!;
  };
  const lookUp = async (name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult> => {
    if (name === "read_grocery_list") return { ok: true, text: PRETEND_GROCERIES };
    if (name === "fetch_page" && !canVisit(String(args.url))) return { ok: false, text: "There's no page at that link (HTTP 404)." };
    return (await replayOrRecord("result", name, args, () => real.callTool(name, args, signal)))!;
  };

  const replayed = new ToolRegistry();
  const specs = new Map(real.getToolSpecs().map((spec) => [spec.function.name, spec.function]));
  for (const name of real.listToolNames()) {
    const needsApproval = real.needsApproval(name);
    const { description, parameters } = specs.get(name)!;
    const tool: Tool = {
      name,
      description,
      inputSchema: parameters,
      title: real.getTitle(name),
      needsApproval,
      timeoutMs: real.getTimeoutMs(name),
      call: (args, signal) => (needsApproval ? pretendToChange(name, args, lookUp, signal) : lookUp(name, args, signal)),
    };
    if (needsApproval) {
      // Previews only look; they never change anything.
      tool.preview = async (args, signal) => {
        const preview = await replayOrRecord("preview", name, args, () => real.previewTool(name, args, signal));
        return preview as ToolResult; // null when the tool has no preview, which the registry allows for
      };
    }
    replayed.register(tool);
  }
  return replayed;

  async function pretendToChange(name: string, args: Record<string, unknown>, look: typeof lookUp, signal: AbortSignal): Promise<ToolResult> {
    const listItems = () => [args.items].flat().map((item) => `- ${typeof item === "string" ? item : JSON.stringify(item)}`).join("\n");
    if (name === "add_grocery_items") return { ok: true, text: `Added:\n${listItems()}` };
    if (name === "check_off_grocery_items") return { ok: true, text: `Checked off:\n${listItems()}` };
    if (name === "add_to_meal_plan") {
      if (String(args.date) < new Date().toLocaleDateString("en-CA")) return { ok: false, text: `${args.date} is in the past. Use get_time to check today's date.` };
      const recipe = await look("read_recipe", { recipe: args.recipe }, signal);
      if (!recipe.ok) return recipe;
      const ingredients = recipe.text.split("\nSteps:")[0]!.split("\n").filter((line) => line.startsWith("- "));
      return { ok: true, text: `Added ${args.recipe} for ${args.meal} on ${args.date}.\nTo buy for it: ${ingredients.map((line) => line.slice(2)).join("; ")}` };
    }
    const preview = await replayOrRecord("preview", name, args, () => real.previewTool(name, args, signal));
    return { ok: true, text: `Saved. ${preview?.text ?? ""}` };
  }
}

function readRecordings(file: string): Record<string, ToolResult | null> {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

function sortKeys(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(args).sort(([first], [second]) => first.localeCompare(second)));
}
