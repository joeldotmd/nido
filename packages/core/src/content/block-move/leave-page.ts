/** Build the edits that remove moved blocks from the source page. */

import type { EditBlock, PageEdit } from "../content-contract.js";
import { childrenOf, isWithin, type StartDocument } from "../page-edit/start-document.js";
import { labelsDefinedAgain } from "./definitions.js";
import type { SelectedRun } from "./selected-run.js";

export const parentOf = (key: string): string | null =>
  key.includes(".") ? key.slice(0, key.lastIndexOf(".")) : null;

const indexOf = (key: string): number =>
  Number(key.slice(key.lastIndexOf(".") + 1).replace("b", ""));

/** Delete the selected blocks and any lists or quotes left empty. */
function deletions(keys: Iterable<string>, document: StartDocument): PageEdit[] {
  const deleted = new Set(keys);
  for (const key of deleted) {
    // Set iteration also visits newly added keys, so an empty parent can trigger a check of its own
    // parent.
    const parent = parentOf(key);
    const type = parent === null ? null : document.byKey.get(parent)!.data.type;
    if (type !== "list" && type !== "quote") continue;
    if (childrenOf(document, parent).every((child) => deleted.has(child.key))) deleted.add(parent!);
  }
  const edits: PageEdit[] = [];
  const outermost = [...deleted].filter(
    (key) => ![...deleted].some((other) => other !== key && isWithin(key, other)),
  );
  const ordered = outermost
    .map((key) => ({ parent: parentOf(key), index: indexOf(key) }))
    .sort((left, right) => left.index - right.index);
  for (const { parent, index } of ordered) {
    const before = edits.find((edit) => edit.parent === parent && edit.to === index);
    if (before) before.to = index + 1;
    else edits.push({ parent, from: index, to: index + 1, blocks: [] });
  }
  return edits;
}

/**
 * Remove the selected blocks from the source page, and those of their unused definitions whose
 * labels are in `carried`: only ones a destination has. Pass none when the source changed, since
 * new text may refer to them.
 */
export function leavingEdits(
  document: StartDocument,
  { blocks, unused, stillUsed }: SelectedRun,
  carried: ReadonlySet<string>,
): PageEdit[] {
  const leaving = unused.filter(({ label }) => carried.has(label)).map(({ block }) => block);
  const edits = deletions(
    [...blocks, ...leaving].map(({ key }) => key),
    document,
  );
  if (stillUsed.length === 0) return edits;
  // They left inside a block, so they go at the end of the page, where definitions usually are.
  // Markdown uses the first definition of a label. Restore shared definitions where the blocks were
  // if appending them would change which definition comes first.
  const again = labelsDefinedAgain(document);
  const isAgain = stillUsed.some(({ label }) => again.has(label));
  const at = isAgain ? indexOf(blocks[0]!.key.split(".")[0]!) : document.blocks.length;
  const added = stillUsed.map(({ text }): EditBlock => ({ kind: "exact", text, front: "" }));
  const there = edits.find((edit) => edit.parent === null && edit.from <= at && at <= edit.to);
  if (there) there.blocks = added;
  else edits.push({ parent: null, from: at, to: at, blocks: added });
  return edits;
}
