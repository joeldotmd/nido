import {
  CLIENT_INFO_META_KEY,
  type McpServer,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { accessStateFolder, openConnectedApps, type ConnectedApps } from "@nido/core";
import { z } from "zod";
import type { ToolContext } from "./tools/tool.js";

const SentAppSchema = z.object({ [CLIENT_INFO_META_KEY]: z.object({ name: z.string() }) });

/** Newer MCP versions send the app's name with each call. Older ones send it once, on connecting. */
function sentName(server: McpServer, call: ServerContext): string {
  const sent = SentAppSchema.safeParse(call.mcpReq.envelope);
  if (sent.success) return sent.data[CLIENT_INFO_META_KEY].name;
  return server.server.getClientVersion()?.name ?? "";
}

const listFor = new Map<string, ConnectedApps>();

/** Saves that the app used Nido. Reading works even if this fails. */
export async function saveAppUse(
  server: McpServer,
  call: ServerContext,
  { findHome }: ToolContext,
): Promise<void> {
  try {
    const homePath = await findHome();
    const folder = homePath === null ? null : accessStateFolder(homePath);
    if (folder === null) return;
    const apps = listFor.get(folder) ?? openConnectedApps(folder);
    listFor.set(folder, apps);
    await apps.useLocalApp(sentName(server, call));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
  }
}
