import { findNestRootById, readNestIdAndName } from "../../nests/nest-details.js";
import { findChange, type Change, type MovedOut } from "./change-lookup.js";
import { undoText } from "./undo-text.js";
import { UndoError } from "./undo-types.js";

/** `here` is the Nest where undo started, which can be either end of the move. */
export type UndoNests = {
  here: { id: string; name: string; rootPath: string };
  other: { id: string; name: string; rootPath: string };
};

/** Resolve a Nest ID to its root. Steps without an ID use the current context's root. */
export function nestRootIn(
  context: { nestRoot: string; nests: UndoNests | null },
  nestId: string | undefined,
): string {
  if (nestId === undefined || context.nests === null) return context.nestRoot;
  const { here, other } = context.nests;
  return nestId === other.id ? other.rootPath : here.rootPath;
}

/** Either Nest can start the undo, so use the step's IDs to match names to paths. */
export function movedBetween(
  { nests }: { nests: UndoNests | null },
  { fromNestId, toNestId }: { fromNestId?: string | undefined; toNestId?: string | undefined },
) {
  if (!nests || !fromNestId || !toNestId) return {};
  const nameOf = (id: string) => (id === nests.other.id ? nests.other.name : nests.here.name);
  return {
    fromNestId,
    toNestId,
    fromNestName: nameOf(fromNestId),
    toNestName: nameOf(toNestId),
  };
}

type OtherNest = { id: string; name: string; moveId: string; missing: string };

/**
 * Read the other Nest's ID and name from the local record. For a redo, follow the undo's move
 * step. Return null for local changes or missing IDs. `missing` explains which Nest couldn't be
 * found.
 */
async function otherNestOf(nestRoot: string, change: Change | MovedOut): Promise<OtherNest | null> {
  if (change.kind === "moved-out") {
    const { id: moveId, target, outcome, keptPaths } = change.record;
    if (outcome === "rolled-back") {
      if (keptPaths.length > 0) throw new UndoError("refused", undoText.recovered(target.path));
      throw new UndoError("unfinished", undoText.rolledBack(target.path));
    }
    const { nestId: id, nestName: name } = target;
    if (!id || !name) return null;
    return { id, name, moveId, missing: undoText.missingNestFrom(target.path, name) };
  }
  if (change.kind === "transfer") {
    const { id: moveId, operation, source, outcome, targetPath } = change.record;
    // Report an unfinished move even if the other Nest is missing.
    if (operation !== "move" || outcome !== "complete") return null;
    if (source.scope !== "nest" || source.relation !== "other") return null;
    const { nestId: id, nestName: name } = source;
    if (!id || !name) return null;
    return { id, name, moveId, missing: undoText.missingNestTo(targetPath, name) };
  }
  if (change.kind !== "undo") return null;
  const step = change.record.steps.find((ran) => ran.action === "move" && ran.toNestId);
  if (step?.action !== "move") return null;
  const move = await findChange(nestRoot, step.id);
  if (!move) throw new UndoError("changed", undoText.changed(step.to));
  return otherNestOf(nestRoot, move);
}

/**
 * The other Nest recorded this Nest's name when the move started. Use that name so undo
 * shows the same names from either Nest after a rename. Fall back to the current name
 * if we can't find a matching record.
 */
async function ownNameInMove(
  otherRoot: string,
  moveId: string,
  own: { id: string; name: string },
): Promise<string> {
  const there = await findChange(otherRoot, moveId).catch(() => null);
  const us = there && (await otherNestOf(otherRoot, there).catch(() => null));
  return us?.id === own.id ? us.name : own.name;
}

/**
 * Look up the other Nest by ID in the Home's Nest list. Fail if the lookup misses. Return null if
 * there's no other Nest to look up or the local Nest has no ID.
 */
export async function findUndoNests(
  nestRoot: string,
  change: Change | MovedOut,
  homePath: string | null | undefined,
): Promise<UndoNests | null> {
  const found = await otherNestOf(nestRoot, change);
  const own = found && (await readNestIdAndName(nestRoot));
  if (!found || !own) return null;
  const { id, name, moveId, missing } = found;
  const rootPath = homePath && id !== own.id ? await findNestRootById(homePath, id) : null;
  if (!rootPath) throw new UndoError("other-nest", missing);
  return {
    here: {
      id: own.id,
      name: await ownNameInMove(rootPath, moveId, own),
      rootPath: nestRoot,
    },
    other: { id, name, rootPath },
  };
}

/** Follow a source record to the target Nest, where the move's digests are stored. */
export async function changeToUndo(
  nestRoot: string,
  change: Change | MovedOut,
  nests: UndoNests | null,
): Promise<{ change: Change; nestRoot: string }> {
  if (change.kind !== "moved-out") return { change, nestRoot };
  const { id, target, outcome } = change.record;
  if (!nests) throw new UndoError("not-found", undoText.notFound(id));
  const there = await findChange(nests.other.rootPath, id);
  const isSameMove =
    there?.kind === "transfer" &&
    there.record.source.scope === "nest" &&
    there.record.source.nestId === nests.here.id;
  if (!isSameMove) {
    // An interrupted move may have stopped before writing the target record.
    throw outcome === "interrupted"
      ? new UndoError("unfinished", undoText.unfinished(target.path))
      : new UndoError("changed", undoText.cantCheck(target.path));
  }
  return { change: there, nestRoot: nests.other.rootPath };
}
