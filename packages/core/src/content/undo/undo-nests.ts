import { findNestRootById, readNestIdAndName } from "../../nests/nest-details.js";
import { findChange, type Change, type MovedOut } from "./change-lookup.js";
import { undoText } from "./undo-text.js";
import { UndoError } from "./undo-types.js";

/** The two Nests of a move between Nests: the one the undo was started in, and the other. */
export type UndoNests = {
  here: { id: string; rootPath: string };
  other: { id: string; name: string; rootPath: string };
};

/** The folder of the Nest with this ID, or the context's own Nest when the undo names none. */
export function nestRootIn(
  context: { nestRoot: string; nests: UndoNests | null },
  nestId: string | undefined,
): string {
  if (nestId === undefined || context.nests === null) return context.nestRoot;
  const { here, other } = context.nests;
  return nestId === other.id ? other.rootPath : here.rootPath;
}

type OtherNest = { id: string; name: string; missing: string };

/**
 * The other Nest of the move that `change` is, or that the undo `change` ran, by this Nest's record
 * of it. `missing` is the refusal when that Nest can't be found. Null for a change within one Nest
 * and for a record without the other Nest's ID.
 */
async function otherNestOf(nestRoot: string, change: Change | MovedOut): Promise<OtherNest | null> {
  if (change.kind === "moved-out") {
    const { target, outcome } = change.record;
    if (outcome === "rolled-back") {
      throw new UndoError("unfinished", undoText.rolledBack(target.path));
    }
    const { nestId: id, nestName: name } = target;
    return id && name ? { id, name, missing: undoText.missingNestFrom(target.path, name) } : null;
  }
  if (change.kind === "transfer") {
    const { operation, source, outcome, targetPath } = change.record;
    // A move that didn't finish is refused for that, whether or not its other Nest is there.
    if (operation !== "move" || outcome !== "complete") return null;
    if (source.scope !== "nest" || source.relation !== "other") return null;
    const { nestId: id, nestName: name } = source;
    return id && name ? { id, name, missing: undoText.missingNestTo(targetPath, name) } : null;
  }
  if (change.kind !== "undo") return null;
  const step = change.record.steps.find((ran) => ran.action === "move" && ran.toNestId);
  if (step?.action !== "move") return null;
  const move = await findChange(nestRoot, step.id);
  if (!move) throw new UndoError("changed", undoText.changed(step.to));
  return otherNestOf(nestRoot, move);
}

/**
 * Finds the other Nest of a move between Nests by its ID, in the Home's Nest list. Refuses when it
 * can't be found. Null when the change needs no other Nest, or this Nest has no ID.
 */
export async function findUndoNests(
  nestRoot: string,
  change: Change | MovedOut,
  homePath: string | null | undefined,
): Promise<UndoNests | null> {
  const found = await otherNestOf(nestRoot, change);
  const own = found && (await readNestIdAndName(nestRoot));
  if (!found || !own) return null;
  const { id, name, missing } = found;
  const rootPath = homePath && id !== own.id ? await findNestRootById(homePath, id) : null;
  if (!rootPath) throw new UndoError("other-nest", missing);
  return { here: { id: own.id, rootPath: nestRoot }, other: { id, name, rootPath } };
}

/**
 * The record to undo by, and the Nest that holds it. For a move that left this Nest, that's the
 * other Nest's record: only it says how the move left things.
 */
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
    // The other Nest gets its record when the move ends.
    throw outcome === "interrupted"
      ? new UndoError("unfinished", undoText.unfinished(target.path))
      : new UndoError("changed", undoText.cantCheck(target.path));
  }
  return { change: there, nestRoot: nests.other.rootPath };
}
