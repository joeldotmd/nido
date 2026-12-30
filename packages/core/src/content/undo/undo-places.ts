import { join } from "node:path";
import { nodeFileSystem } from "../../filesystem/filesystem.js";
import type { UndoItemPlace, UndoPlaces, UndoStep } from "../content-contract.js";
import { peekTransferTransaction } from "../transfer-state.js";
import { readTrashEntry, TRASH_RELATIVE_DIR } from "../trash-state.js";
import { findChange } from "./change-lookup.js";
import { hasLeftNest, locateItem } from "./item-locate.js";
import type { UndoAction, UndoJournal } from "./undo-types.js";

type Progress = Pick<UndoJournal, "actions" | "done" | "pendingTransferId">;
type MoveAction = Extract<UndoAction, { action: "move" }>;

const inNest = (path: string): UndoItemPlace => ({ in: "nest", path });

const isThere = async (nestRoot: string, path: string) =>
  (await nodeFileSystem.stat(join(nestRoot, ...path.split("/")))) !== null;

/** Try the item’s previous paths in turn until an ID lookup finds it or confirms it’s gone. */
async function byId(nestRoot: string, paths: string[]): Promise<UndoItemPlace | null> {
  for (const path of paths) {
    const found = await locateItem(nestRoot, path);
    if (found === "gone") return null;
    if (found) return found;
  }
  return null;
}

/**
 * A move copies the item, verifies the copy, then removes the original. Both paths can have the
 * same ID, so use the transfer stage to identify the complete copy.
 */
async function movePlace(
  nestRoot: string,
  { from, to }: MoveAction,
  ran: boolean,
  transferId: string | null,
): Promise<Pick<UndoPlaces, "item" | "leftover">> {
  const [atFrom, atTo] = [await isThere(nestRoot, from), await isThere(nestRoot, to)];
  const tx =
    !ran && transferId ? await peekTransferTransaction(nodeFileSystem, nestRoot, transferId) : null;
  if (tx?.stage === "copying" || tx?.stage === "verifying") {
    // Until verification finishes, only the original is known to be complete.
    if (!atFrom) return { item: null };
    return { item: inNest(from), ...(atTo && { leftover: to }) };
  }
  if (tx) {
    if (!atTo) return { item: null };
    // Only report files at the source as remnants of the original if the move stopped while
    // removing it.
    const left = atFrom && tx.stage === "removing-source";
    return { item: inNest(to), ...(left && { leftover: from }) };
  }
  const change = !ran && transferId ? await findChange(nestRoot, transferId) : null;
  // Recovery kept some of the only copies at the destination, so neither path has the whole item.
  if (change?.kind === "transfer" && change.record.keptPaths.length > 0) return { item: null };
  const moved = ran || (change?.kind === "transfer" && change.record.outcome === "complete");
  const [first, second] = moved ? [to, from] : [from, to];
  if (moved ? atTo : atFrom) return { item: inNest(first) };
  // Another program might have moved the item again. Look it up by ID before relying on the other
  // path.
  const found = await byId(nestRoot, [first, second]);
  if (found) return { item: found };
  // The item at the other path isn’t this one if this one went to another Nest.
  if (await hasLeftNest(nestRoot, first)) return { item: null };
  return { item: (moved ? atFrom : atTo) ? inNest(second) : null };
}

async function placeOf(
  nestRoot: string,
  action: Exclude<UndoAction, MoveAction>,
  step: UndoStep | undefined,
): Promise<UndoItemPlace | null> {
  // Items that nobody has opened have no ID of their own. Once the move to trash finishes, use the
  // step’s ID to find the trash entry.
  const entryId =
    action.action === "restore" && !step
      ? action.entryId
      : action.action === "trash"
        ? step?.id
        : undefined;
  if (entryId !== undefined) {
    const trashFolder = join(nestRoot, TRASH_RELATIVE_DIR);
    const { item } = await readTrashEntry(nodeFileSystem, trashFolder, entryId);
    if (item) return { in: "trash" };
  }
  if (action.action === "trash" && step) return byId(nestRoot, [action.path]);
  if (await isThere(nestRoot, action.path)) return inNest(action.path);
  return byId(nestRoot, [action.path]);
}

/**
 * Locate the item and, for Replace, the other item involved. Return `null` for an empty plan or one
 * with more than two actions.
 */
export async function findUndoPlaces(
  nestRoot: string,
  { actions, done, pendingTransferId }: Progress,
): Promise<UndoPlaces | null> {
  const moveAt = actions.findIndex((action) => action.action === "move");
  const mainAt = moveAt === -1 ? 0 : moveAt;
  const main = actions[mainAt];
  if (!main || actions.length > 2) return null;
  // A place can only name a path in this Nest, and the item can be in the other one.
  if (main.action === "move" && main.fromNestId !== main.toNestId) return { item: null };
  const places: UndoPlaces =
    main.action === "move"
      ? await movePlace(nestRoot, main, mainAt < done.length, pendingTransferId)
      : { item: await placeOf(nestRoot, main, done[mainAt]) };
  const otherAt = actions.length === 2 ? 1 - mainAt : -1;
  const other = actions[otherAt];
  if (other && other.action !== "move") {
    places.replaced = await placeOf(nestRoot, other, done[otherAt]).catch(() => null);
  }
  return places;
}
