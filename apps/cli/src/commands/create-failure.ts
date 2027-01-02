import { CreateItemError } from "@nido/core";
import { NestBusyError } from "../nest-turn.js";

/** `label` names the command, as in “Create page”. */
export function createFailure(label: string, error: unknown): string {
  if (error instanceof NestBusyError) return error.message;
  if (error instanceof CreateItemError) {
    if (error.code !== "invalid-name" && error.code !== "failed") return error.message;
    if (error.cause instanceof Error) return `${label} failed: ${error.cause.message}`;
  }
  return `${label} failed: ${error instanceof Error ? error.message : String(error)}`;
}
