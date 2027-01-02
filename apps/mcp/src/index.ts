import { join } from "node:path";
import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type { z } from "zod";
import { saveAppUse } from "./connected-app.js";
import { INSTRUCTIONS } from "./instructions.js";
import {
  fetchTool,
  globTool,
  grepTool,
  listDirectoryTool,
  listRootsTool,
  readFilesTool,
  readFileTool,
  searchTool,
} from "./tools/index.js";
import type { Tool, ToolContext } from "./tools/tool.js";

const SKILLS_FOLDER = join(import.meta.dir, "..", "skills");

function register<Input extends z.ZodObject, Output extends z.ZodObject>(
  server: McpServer,
  tool: Tool<Input, Output>,
  context: ToolContext,
): void {
  // The package can't type a callback for schemas that are still generic.
  const inputSchema: z.ZodObject = tool.input;
  const outputSchema: z.ZodObject = tool.output;
  server.registerTool(
    tool.name,
    {
      description: tool.description,
      inputSchema,
      outputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input, call): Promise<CallToolResult> => {
      await saveAppUse(server, call, context);
      const { answer, images = [] } = await tool.run(tool.input.parse(input), {
        ...context,
        signal: call.mcpReq.signal,
      });
      const pictures = images.map(({ data, mediaType }) => ({
        type: "image" as const,
        data: Buffer.from(data).toString("base64"),
        mimeType: mediaType,
      }));
      return {
        structuredContent: answer,
        content: [{ type: "text", text: JSON.stringify(answer) }, ...pictures],
      };
    },
  );
}

/** Answers the app on stdout until it closes stdin. */
export async function serveMcp({
  version,
  ...started
}: Pick<ToolContext, "folder" | "findHome"> & { version: string }): Promise<void> {
  const context: ToolContext = { ...started, idMaps: new Map(), foundPages: new Map() };
  // Any other text on stdout breaks the connection.
  console.log = console.info = console.debug = console.error;
  const skills = await loadSkills(SKILLS_FOLDER);
  serveStdio(
    () => {
      const server = new McpServer(
        { name: "nido", version },
        { instructions: INSTRUCTIONS, extensions: [skills] },
      );
      register(server, listRootsTool, context);
      register(server, listDirectoryTool, context);
      register(server, readFileTool, context);
      register(server, readFilesTool, context);
      register(server, globTool, context);
      register(server, grepTool, context);
      register(server, searchTool, context);
      register(server, fetchTool, context);
      return server;
    },
    { onerror: (error) => console.error(error.message) },
  );
}
