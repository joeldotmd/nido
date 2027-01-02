import {
  findTransfer,
  loadRegisteredNests,
  UnreadableTransferError,
  type FoundTransfer,
} from "@nido/core";
import { recordAnswer, type MoveAnswer } from "./move-answers.js";
import { PlaceError } from "./place.js";
import { rootsIn } from "./roots.js";
import type { ToolContext } from "./tool.js";

type EndedTransfer = Extract<FoundTransfer, { state: "ended" }>;

/** Looks for the transfer's own record in every Nest, since a new connection knows only the ID. */
export async function findInNests(id: string, context: ToolContext): Promise<FoundTransfer | null> {
  let unreadable: unknown;
  for (const { kind, path } of await rootsIn(context)) {
    if (kind !== "nest") continue;
    try {
      const found = await findTransfer(path, id);
      if (found) return found;
    } catch (error) {
      // Keep looking in case another Nest has the record.
      unreadable ??= error;
    }
  }
  if (unreadable instanceof UnreadableTransferError)
    throw new PlaceError(
      `the record at \`${unreadable.path}\` couldn't be read. Tell the user which record you couldn't read`,
    );
  if (unreadable !== undefined) throw unreadable;
  return null;
}

/** Returns null if the source was outside a Nest or its Nest can’t be found. */
async function sourceNestOf(
  { nestRoot, record: { source } }: EndedTransfer,
  { findHome }: ToolContext,
): Promise<string | null> {
  if (source.scope !== "nest") return null;
  if (source.relation === "same") return nestRoot;
  const homePath = await findHome();
  if (homePath === null || source.nestId === null) return null;
  const nests = await loadRegisteredNests(homePath).catch(() => []);
  return nests.find((nest) => nest.id === source.nestId)?.rootPath ?? null;
}

/** The answer for a transfer whose record says how it ended. */
export async function endedAnswer(
  id: string,
  found: EndedTransfer,
  context: ToolContext,
): Promise<MoveAnswer> {
  return recordAnswer(id, found, await sourceNestOf(found, context));
}
