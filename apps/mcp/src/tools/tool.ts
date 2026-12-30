import type { ActionContext } from "@nido/core";
import type { z } from "zod";

export type ToolImage = { mediaType: string; data: Uint8Array };

/** What the connection knows, never the request. `folder` is where the app was started. */
export type ToolContext = Required<Pick<ActionContext, "folder">> & Pick<ActionContext, "homePath">;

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
