import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { describeApps } from "../../src/apps.ts";
import { describeHomeAi, startBackups } from "../../src/backups/backups.ts";

const root = mkdtempSync(path.join(os.tmpdir(), "home-ai-backups-"));
after(() => rmSync(root, { recursive: true, force: true }));

test("the backup program gets told where everything is", () => {
  const { dataFolder, settingsFile, containers } = describeHomeAi(describeApps());
  assert.ok(path.isAbsolute(dataFolder));
  assert.equal(path.basename(settingsFile), ".env");
  assert.deepEqual(
    (containers as { appName: string; folder: string; mountedAt: string }[]).map((container) => [
      container.appName,
      path.relative(dataFolder, container.folder),
      container.mountedAt,
    ]),
    [
      ["Kitchen", "kitchen", "/app/data"],
      ["Family Hub", path.join("family-hub", "data"), "/data"],
    ],
  );
});

test("it hands home-ai to the program, and a missing one only shows a problem", async (context) => {
  assert.deepEqual(await (await startBackups([], "")).getStatus(), [], "backups are off");

  mkdirSync(path.join(root, "src"));
  writeFileSync(
    path.join(root, "src", "client.ts"),
    "export const backUpApp = (app: { id: string }) => ({ getStatus: async () => [app.id], stop: () => {} });",
  );
  assert.deepEqual(await (await startBackups([], root)).getStatus(), ["home-ai"]);

  context.mock.method(console, "error", () => {});
  const [status] = await (await startBackups([], path.join(root, "nowhere"))).getStatus();
  assert.match(status!.problem!, /isn't where HOME_AI_BACKUPS says/);
});
