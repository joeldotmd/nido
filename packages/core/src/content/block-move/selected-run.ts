/** Decide which definitions to move, copy, or leave on the source page. */

import type { BlockRun, PageBlock } from "../content-contract.js";
import { isWithin, type StartDocument } from "../page-edit/start-document.js";
import { definitionsIn, definitionsUsed, labelsWritten, type Definition } from "./definitions.js";
import { blocksOf } from "./taken-run.js";

export type SelectedRun = {
  /** The selected blocks, without link and footnote definitions. */
  blocks: PageBlock[];
  /** Selected definitions with no references. Move them as written. */
  loose: Definition[];
  /** Definitions the source page will no longer need after the move. */
  unused: Definition[];
  /** Definitions nested in the selection that the source still needs. Leave a copy behind. */
  stillUsed: Definition[];
};

/**
 * Separate the selected blocks from their definitions and follow references between definitions.
 * Return null if the selected range doesn't exist.
 */
export function selectRun(document: StartDocument, run: BlockRun): SelectedRun | null {
  const selected = blocksOf(document, run);
  if (selected === null) return null;
  const all = definitionsIn(document);
  const chosen = [...all.values()].filter(({ block }) => selected.includes(block));
  const blocks = selected.filter((block) => !chosen.some((each) => each.block === block));
  const inside = [...all.values()].filter(({ block }) =>
    blocks.some(({ key }) => isWithin(block.key, key)),
  );
  const used = new Set(definitionsUsed(blocks, document).map(({ label }) => label));

  // Selected definitions can refer to other definitions.
  const chosenBlocks = chosen.map(({ block }) => block);
  const candidates = new Set([
    ...definitionsUsed([...blocks, ...chosenBlocks], document).map(({ label }) => label),
    ...chosen.map(({ label }) => label),
  ]);
  let unused = [...all.values()].filter(
    (each) => candidates.has(each.label) && !inside.includes(each),
  );
  for (;;) {
    // Keep a definition if its label appears anywhere else, even in code or HTML.
    const needed = labelsWritten(document, [...blocks, ...unused.map(({ block }) => block)]);
    // A definition copied back to the source can use others, inside the selection or outside it.
    const copied = inside.filter(({ label }) => needed.has(label)).map(({ block }) => block);
    for (const { label } of definitionsUsed(copied, document)) needed.add(label);
    const still = unused.filter(({ label }) => !needed.has(label));
    if (still.length === unused.length) {
      return {
        blocks,
        loose: chosen.filter((each) => unused.includes(each) && !used.has(each.label)),
        unused,
        stillUsed: inside.filter(({ label }) => needed.has(label)),
      };
    }
    unused = still;
  }
}
