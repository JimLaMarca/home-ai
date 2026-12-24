import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Config } from "../config.ts";
import { registerMcpTools } from "./mcp-tools.ts";
import { ToolRegistry } from "./registry.ts";

export type ToolServer = { registry: ToolRegistry; close(): Promise<void> };

const TOOL_SERVER_FILE = path.resolve(import.meta.dirname, "../tools/tools-server.ts");

/**
 * Starts the MCP tool server as its own process and fills a registry with its tools. If it stops, the next
 * tool call starts it again.
 *
 * @param config its settings, and how long a tool may take
 * @param serverFile the program to start (tests pass a pretend one)
 * @returns the registry, and close() to stop the tool server
 */
export async function startToolServer(
  config: Pick<Config, "tools" | "toolTimeoutMs">,
  serverFile = TOOL_SERVER_FILE,
): Promise<ToolServer> {
  let connection: Promise<Client> | null = null;
  let isClosing = false;

  const connect = async (): Promise<Client> => {
    const client = new Client({ name: "home-ai-harness", version: "0.1.0" });
    client.onclose = () => {
      connection = null;
      if (!isClosing) console.error("[tools] The tool server stopped. It starts again with the next tool call.");
    };
    await client.connect(
      new StdioClientTransport({
        command: process.execPath, // this same node binary
        args: [serverFile],
        // The tool server only sees what's passed here, plus basics like PATH and HOME.
        env: { ...getDefaultEnvironment(), HOME_AI_TOOL_SETTINGS: JSON.stringify(config.tools) },
        stderr: "inherit", // so its errors show up in the terminal
      }),
    );
    return client;
  };

  const getClient = (): Promise<Client> => {
    if (isClosing) throw new Error("home-ai is stopping.");
    connection ??= connect().catch((error) => {
      connection = null;
      throw error;
    });
    return connection;
  };

  const registry = new ToolRegistry();
  await registerMcpTools(registry, getClient, config.toolTimeoutMs);
  return {
    registry,
    async close() {
      isClosing = true;
      await (await connection)?.close();
    },
  };
}
