import { join } from "node:path";
import {
  McpServer,
  type CallToolResult,
  type InputRequiredResult,
} from "@modelcontextprotocol/server";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type { z } from "zod";
import { askForChanges } from "./ask-for-changes.js";
import { saveAppUse } from "./connected-app.js";
import { INSTRUCTIONS } from "./instructions.js";
import {
  createFileTool,
  createFolderTool,
  createMoveTools,
  createPageTool,
  editFileTool,
  fetchTool,
  finishTransferTool,
  globTool,
  grepTool,
  listDirectoryTool,
  listRootsTool,
  listUnfinishedTransfersTool,
  readFilesTool,
  readFileTool,
  renamePageTool,
  searchTool,
} from "./tools/index.js";
import type { Tool, ToolContext } from "./tools/tool.js";

const SKILLS_FOLDER = join(import.meta.dir, "..", "skills");

type ServerSetup = ToolContext & {
  /** Reads the hostnames trusted for this copy's permission links. */
  trustedHosts: () => Promise<string[]>;
};

function register<Input extends z.ZodObject, Output extends z.ZodObject>(
  server: McpServer,
  tool: Tool<Input, Output>,
  { trustedHosts, ...context }: ServerSetup,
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
      annotations: {
        readOnlyHint: !tool.changes || (tool.changes.readOnly ?? false),
        destructiveHint: tool.changes?.destructive ?? false,
        openWorldHint: false,
      },
    },
    async (sent, call): Promise<CallToolResult | InputRequiredResult> => {
      const access = await saveAppUse(server, call, context);
      const input = tool.input.parse(sent);
      if (tool.changes) {
        const { action, operation, itemName } = tool.changes;
        const question = await askForChanges(server, call, {
          access,
          trustedHosts,
          action: typeof action === "function" ? action(input) : action,
          operation,
          itemName: itemName(input),
        });
        if (question) return question;
      }
      const { answer, images = [] } = await tool.run(input, {
        ...context,
        signal: call.mcpReq.signal,
        app: access?.app,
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
}: Pick<ServerSetup, "folder" | "findHome" | "trustedHosts"> & { version: string }): Promise<void> {
  const context: ServerSetup = { ...started, idMaps: new Map(), foundPages: new Map() };
  // Any other text on stdout breaks the connection.
  console.log = console.info = console.debug = console.error;
  // All server instances on this connection share the same move previews.
  const { previewMoveTool, runMoveTool } = createMoveTools();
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
      register(server, createPageTool, context);
      register(server, createFileTool, context);
      register(server, createFolderTool, context);
      register(server, editFileTool, context);
      register(server, renamePageTool, context);
      register(server, previewMoveTool, context);
      register(server, runMoveTool, context);
      register(server, listUnfinishedTransfersTool, context);
      register(server, finishTransferTool, context);
      return server;
    },
    { onerror: (error) => console.error(error.message) },
  );
}
