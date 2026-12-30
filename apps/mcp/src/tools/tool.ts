import type { IdMap } from "@nido/core";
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
  /** Aborts when the app cancels the call. */
  signal?: AbortSignal;
};

export type Tool<Input extends z.ZodType, Output extends z.ZodType> = {
  name: string;
  description: string;
  input: Input;
  output: Output;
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
