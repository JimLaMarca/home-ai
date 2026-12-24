import { hc } from "hono/client";
import { getErrorMessage, goToLoginIfSignedOut } from "#shared/request.ts";
import type { AiRoutes } from "../../../api/ai-api.ts";
import type { ChatEvent, ChatRequest } from "../../../api/protocol.ts";
import { readNdjson } from "./ndjson";

/**
 * Calls the AI's API, with types from the server's routes, like homeApi does for home's. Wrap each call in
 * readSignedInReply().
 */
export const aiApi = hc<AiRoutes>("/ai/api", { headers: { "content-type": "application/json" } });

/**
 * Sends a chat message and streams back what the agent does.
 *
 * @param request the message, and whether to think harder about it
 * @param onEvent called for each event as it arrives: tool calls, tool results, then the answer
 * @param signal gives up on the stream, for when it has gone quiet
 * @returns once the stream ends
 */
export async function sendChatMessage(
  request: ChatRequest,
  onEvent: (event: ChatEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const answer = await aiApi.chat.$post({ json: request }, { init: { signal } });
  goToLoginIfSignedOut(answer);
  if (!answer.ok || !answer.body) throw new Error(await getErrorMessage(answer));
  for await (const event of readNdjson(answer.body)) onEvent(event as ChatEvent);
}
