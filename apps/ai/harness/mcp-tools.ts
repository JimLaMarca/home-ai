import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HAIKU_SWITCH_IDS } from "../shared/haiku-switches.ts";
import { runTool, type ToolDefinition } from "./define-tool.ts";
import type { ToolRegistry, ToolResult } from "./registry.ts";

/**
 * Where home-ai's own details about a tool go. MCP has no place for things like who may use it.
 */
const DETAILS_KEY = "home-ai/tool";
const FOUND_KEY = "home-ai/found";

/**
 * What the tool server says about each tool. access and haiku have no default on purpose: a tool without them stops
 * home-ai from starting, instead of quietly being for everyone.
 */
const detailsSchema = z.object({
  access: z.union([z.literal("everyone"), z.literal("admin"), z.object({ app: z.string() })]),
  haiku: z.enum([...HAIKU_SWITCH_IDS, "always", "never"]).exclude(["rules"]),
  changesThings: z.boolean(),
  askEveryTime: z.boolean().optional(),
  linkInput: z.string().optional(),
  timeoutMs: z.number().optional(),
  jobLabel: z.string().optional(),
  /**
   * The hidden tool that fills in the approval card
   */
  previewTool: z.string().optional(),
});

/**
 * Offers tools over MCP. A preview becomes a hidden tool of its own, that the model never sees.
 */
export function serveTools(server: McpServer, tools: ToolDefinition[]): void {
  for (const tool of tools) {
    const { access, haiku, changesThings, askEveryTime, linkInput, timeoutMs, jobLabel } = tool;
    const previewTool = tool.preview ? `preview_${tool.name}` : undefined;
    const details = { access, haiku, changesThings, askEveryTime, linkInput, timeoutMs, jobLabel, previewTool };
    const addTool = (name: string, action: "run" | "preview", readOnlyHint: boolean) =>
      server.registerTool(
        name,
        {
          title: tool.title,
          description: action === "run" ? tool.description : `Shows what ${tool.name} would do.`,
          annotations: { readOnlyHint },
          inputSchema: tool.input,
          _meta: action === "run" ? { [DETAILS_KEY]: details } : {},
        },
        async (input: Record<string, unknown>, { signal }: { signal: AbortSignal }) => {
          const { ok, text, found, unchecked } = await runTool(tool, action, input, signal);
          return {
            content: [{ type: "text" as const, text }],
            isError: !ok,
            _meta: { [FOUND_KEY]: { found, unchecked } },
          };
        },
      );
    if (previewTool) addTool(previewTool, "preview", true);
    addTool(tool.name, "run", !changesThings);
  }
}

/**
 * Asks an MCP server for its tools and adds each one to the registry, so calling it goes to the server.
 *
 * @param getClient the connection to use, asked for on every call since the server can be started again
 * @param defaultTimeoutMs how long each call gets, unless the tool asks for longer
 * @throws if a tool doesn't say who may use it
 */
export async function registerMcpTools(
  registry: ToolRegistry,
  getClient: () => Client | Promise<Client>,
  defaultTimeoutMs: number,
): Promise<void> {
  const { tools } = await (await getClient()).listTools();
  const allDetails = tools.map((tool) => ({ tool, details: detailsSchema.safeParse(tool._meta?.[DETAILS_KEY]) }));
  const previewNames = new Set(allDetails.map(({ details }) => details.data?.previewTool));

  for (const { tool, details } of allDetails) {
    if (previewNames.has(tool.name)) continue;
    if (!details.success) throw new Error(`The tool "${tool.name}" doesn't say who may use it and what it changes.`);
    const { previewTool, changesThings, ...rest } = details.data;
    const callServer =
      (name: string) =>
      async (args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult> => {
        // The MCP SDK has its own 60 s default request timeout, so pass ours in explicitly too.
        const timeout = rest.timeoutMs ?? defaultTimeoutMs;
        const client = await getClient();
        return readResult(await client.callTool({ name, arguments: args }, undefined, { signal, timeout }));
      };
    registry.register({
      ...rest,
      name: tool.name,
      description: tool.description ?? "",
      title: tool.title,
      inputSchema: tool.inputSchema,
      // Fails closed: a tool that says it only reads in one place but not in the other still asks.
      needsApproval: changesThings || tool.annotations?.readOnlyHint !== true,
      ...(previewTool ? { preview: callServer(previewTool) } : {}),
      call: callServer(tool.name),
    });
  }
}

function readResult(result: Awaited<ReturnType<Client["callTool"]>>): ToolResult {
  const parts = (result.content ?? []) as Array<{ type: string; text?: string }>;
  const text = parts.map((part) => (part.type === "text" ? part.text : `[${part.type} content omitted]`)).join("\n");
  const { found, unchecked } = (result._meta?.[FOUND_KEY] ?? {}) as Pick<ToolResult, "found" | "unchecked">;
  return { ok: !result.isError, text, ...(found ? { found } : {}), ...(unchecked ? { unchecked } : {}) };
}
