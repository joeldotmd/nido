import type { ChangeSender, Connection, IdMap } from "@nido/core";
import type { ActionFacts } from "@nido/core/actions";
import type { z } from "zod";

export type ToolImage = { mediaType: string; data: Uint8Array };

/** The server supplies this context. Tool callers cannot set it. */
export type ToolContext = {
  /** Working directory when `nido mcp` started. */
  folder: string;
  /** Each `list_roots` call checks for a Home, even if none was set up at startup. */
  findHome: () => Promise<string | null>;
  /** Reuse each Nest's ID map across calls to speed up page lookups. */
  idMaps: Map<string, IdMap>;
  /** `search` saves each page's absolute path by ID so `fetch` can skip a second search. */
  foundPages: Map<string, string>;
  /** Aborts when the app cancels the call. */
  signal?: AbortSignal;
  /** How long a change waits for others in the Nest. The default is 30s. */
  maxWaitMs?: number;
  /** The connected app to credit in the change record. */
  app?: Pick<Connection, "id" | "name">;
};

/** The verb or phrase after “Unable to” in a permission error. */
export type ToolOperation = "create" | "edit" | "move" | "run move" | "finish transfer" | "rename";

export type Tool<Input extends z.ZodType, Output extends z.ZodType> = {
  name: string;
  description: string;
  input: Input;
  output: Output;
  /** Set this on every tool that needs permission to make changes. */
  changes?: {
    /** The action the tool runs. For several, give the one that needs the most rights. */
    action: ActionFacts | ((input: z.output<Input>) => ActionFacts);
    operation: ToolOperation;
    /** The path, or a new page's title. Errors show it when the app can't make changes yet. */
    itemName: (input: z.output<Input>) => string;
    /** The tool can remove or overwrite something the user has. */
    destructive?: boolean;
    /** The tool only prepares a change, so apps can treat it as read-only. */
    readOnly?: boolean;
  };
  run: (
    input: z.output<Input>,
    context: ToolContext,
  ) => Promise<{ answer: z.output<Output>; images?: ToolImage[] }>;
};

export function defineTool<Input extends z.ZodType, Output extends z.ZodType>(
  tool: Tool<Input, Output>,
): Tool<Input, Output> {
  return tool;
}

/** Core requires a whole number of milliseconds and a minimum of 1ms. */
export const timeLeft = (until: number) => Math.max(1, Math.floor(until - performance.now()));

/** Identify the requesting app in the change record. */
export const senderOf = ({
  app,
}: ToolContext): Extract<ChangeSender, { kind: "connection" }> | undefined =>
  app && { kind: "connection", id: app.id, name: app.name };
