// Lets the AI use Kitchen, through its own Mealie account:
//   npm run kitchen:connect-ai              (the account named home-ai)
//   npm run kitchen:connect-ai -- <name>    (a different account)

import path from "node:path";
import { promptHidden } from "../../src/auth/prompt-hidden.ts";
import { projectRoot } from "../../src/config.ts";
import { ConnectError, connectAiAccount } from "./ai-account.ts";
import { kitchenConfig } from "./config.ts";

const username = process.argv[2] ?? "home-ai";

try {
  const password = await promptHidden(`Kitchen password for ${username}: `);
  await connectAiAccount({
    mealieUrl: kitchenConfig.mealieUrl,
    username,
    password,
    envFile: path.join(projectRoot, ".env"),
  });
  console.log("The AI can use Kitchen now. Its token is saved in .env, and the password isn't saved anywhere.");
  console.log("Restart the home server (npm start) to use it.");
} catch (error) {
  if (!(error instanceof ConnectError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
