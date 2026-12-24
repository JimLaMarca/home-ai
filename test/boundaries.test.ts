import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

// The rules (also in the README):
//   - Home (src/, web/) imports an app only through that app's index.ts.
//   - Apps import only these parts of home.
//   - Apps never import each other.
const SHARED_WITH_APPS = [
  "src/config.ts",
  "src/containers/",
  "src/files/",
  "src/auth/",
  "src/calendars/",
  "src/http/",
  "src/server-status/",
  "src/weather/",
  "web/shared/",
];
const root = path.resolve(import.meta.dirname, "..");

/**
 * Finds every relative import in a source file.
 *
 * @returns the imported paths, relative to the project root
 */
function findImports(file: string): string[] {
  const text = readFileSync(path.join(root, file), "utf8");
  const importPaths = [...text.matchAll(/(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g)].map((match) => match[1]!);
  return importPaths.map((importPath) => path.join(path.dirname(file), importPath));
}

function listSourceFiles(folder: string): string[] {
  if (!existsSync(path.join(root, folder))) return [];
  return readdirSync(path.join(root, folder), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes("node_modules"))
    .map((file) => path.join(folder, file));
}

/**
 * Checks one import against the rules.
 *
 * @returns what's wrong with it, or null if it's allowed
 */
function getProblem(file: string, imported: string): string | null {
  const importedApp = /^apps\/([^/]+)\//.exec(imported)?.[1];
  const ownApp = /^apps\/([^/]+)\//.exec(file)?.[1];
  if (!ownApp) {
    return importedApp && imported !== `apps/${importedApp}/index.ts` ? "home may only import an app's index.ts" : null;
  }
  if (importedApp) return importedApp === ownApp ? null : "apps can't import each other";
  return SHARED_WITH_APPS.some((shared) => imported.startsWith(shared))
    ? null
    : "that part of home isn't shared with apps";
}

test("home and the apps only import what the boundary rules allow", () => {
  const files = [...listSourceFiles("src"), ...listSourceFiles("web"), ...listSourceFiles("apps")];
  assert.ok(files.length > 50, "found the source files");
  const problems = files.flatMap((file) =>
    findImports(file).flatMap((imported) => {
      const problem = getProblem(file, imported);
      return problem ? [`${file} imports ${imported}: ${problem}`] : [];
    }),
  );
  assert.deepEqual(problems, []);
});

test("Family Hub's feeds only import what their container can see", () => {
  // docker-compose.yml mounts just these folders, so any other import stops the weather and the room readings.
  const composeFile = readFileSync(path.join(root, "apps/family-hub/docker-compose.yml"), "utf8");
  const folders = ["apps/family-hub/feeds/", "src/weather/"];
  for (const folder of folders) assert.ok(composeFile.includes(`:/home-ai/${folder.slice(0, -1)}:ro`), folder);
  const outside = folders
    .flatMap(listSourceFiles)
    .flatMap(findImports)
    .filter((imported) => !folders.some((folder) => imported.startsWith(folder)));
  assert.deepEqual(outside, []);
});

test("the rules catch what they should", () => {
  assert.equal(getProblem("src/server.ts", "apps/ai/index.ts"), null);
  assert.match(getProblem("src/server.ts", "apps/ai/config.ts")!, /index\.ts/);
  assert.equal(getProblem("apps/ai/index.ts", "src/http/json.ts"), null);
  assert.match(getProblem("apps/ai/index.ts", "src/home.ts")!, /isn't shared/);
  assert.equal(getProblem("src/apps.ts", "apps/kitchen/index.ts"), null);
  assert.match(getProblem("apps/ai/index.ts", "apps/kitchen/index.ts")!, /each other/);
});
