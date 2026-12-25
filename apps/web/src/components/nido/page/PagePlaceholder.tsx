import { seededLengths, windowHeight } from "../placeholder-shapes";
import { TextSkeleton } from "../TextSkeleton";

/** A block of a Page still loading: a paragraph, a heading or a list, with its text's length. */
export type PlaceholderBlock =
  { kind: "p" | "h2" | "h3"; length: number } | { kind: "ul"; items: number[] };

// Estimates, in characters and px, used only to count the blocks that fill the window. The blocks
// themselves take the Page's own type.
const LINE_CHARACTERS = 100;
const LINE_HEIGHT = 27;
const BLOCK_GAP = 16;
/** Past two screens nobody sees a placeholder that doesn't match. */
const MAX_BLOCKS = 60;

/**
 * Blocks seeded by `seed` until they fill the window, or until they'd hold more text than `size`,
 * the file's bytes when known, so a short Page stays short.
 */
export function pagePlaceholderBlocks(seed: string, size: number | null): PlaceholderBlock[] {
  const random = seededLengths(seed, MAX_BLOCKS * 3, 0, 99);
  const blocks: PlaceholderBlock[] = [];
  let height = 0;
  let characters = 0;
  for (let index = 0; index < MAX_BLOCKS && height < windowHeight(); index++) {
    if (size !== null && characters >= size) break;
    const [first = 0, second = 0, third = 0] = random.slice(index * 3, index * 3 + 3);
    let block: PlaceholderBlock;
    if (index % 5 === 3) {
      block = { kind: "h2", length: 12 + (first % 20) };
      height += LINE_HEIGHT + 2 * BLOCK_GAP;
    } else if (index % 7 === 5) {
      block = { kind: "ul", items: [30 + first / 2, 30 + second / 2, 30 + third / 2] };
      height += 3 * LINE_HEIGHT + BLOCK_GAP;
    } else {
      const lines = 3 + (first % 3);
      block = { kind: "p", length: lines * LINE_CHARACTERS - (second % 60) };
      height += lines * LINE_HEIGHT + BLOCK_GAP;
    }
    characters +=
      block.kind === "ul" ? block.items.reduce((sum, item) => sum + item, 0) : block.length;
    blocks.push(block);
  }
  return blocks;
}

/**
 * Draws `blocks` as the Page's real elements, so their margins and lines are the Page's. Hidden
 * from screen readers.
 */
export function PagePlaceholder({ blocks }: { blocks: PlaceholderBlock[] }) {
  return (
    <div className="nido-markdown" aria-hidden="true">
      {blocks.map((block, index) => {
        switch (block.kind) {
          case "ul":
            return (
              <ul key={index}>
                {block.items.map((length, item) => (
                  <li key={item}>
                    <TextSkeleton length={length} prose />
                  </li>
                ))}
              </ul>
            );
          case "h2":
            return (
              <h2 key={index}>
                <TextSkeleton length={block.length} prose />
              </h2>
            );
          case "h3":
            return (
              <h3 key={index}>
                <TextSkeleton length={block.length} prose />
              </h3>
            );
          case "p":
            return (
              <p key={index}>
                <TextSkeleton length={block.length} prose />
              </p>
            );
        }
      })}
    </div>
  );
}
