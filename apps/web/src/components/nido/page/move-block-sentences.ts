import type { ItemSummary, MoveBlocksAnswer, UndoAnswer } from "@nido/core/content-contract";

/** Preview text and messages for moving a block or undoing a move. */

/** Default title when the block has no usable first line. */
export const UNTITLED = "Untitled";

/**
 * Prefer the title. Otherwise use the name without a single-file page's Markdown extension. Use the
 * Nest name for the root.
 */
export function placeName(item: ItemSummary | undefined, nestName: string): string {
  if (item === undefined) return nestName;
  if (item.title !== null) return item.title;
  return item.pageRepresentation === "standalone-markdown"
    ? item.name.replace(/\.(?:md|markdown)$/iu, "")
    : item.name;
}

export const addedToPage = (page: string) => `This block will be added to the end of “${page}”.`;

export const becomesPage = (title: string | null, folder: string) =>
  `This block will become a new page titled “${title ?? UNTITLED}” in “${folder}”.`;

export const movedTo = (place: string) => `Moved to “${place}”`;

/** A short reason for the message's first line. Each detail goes on its own line below it. */
export type Reason = { title: string; details: string[] };

export const IN_BOTH: Reason = {
  title: "Original block still here.",
  details: ["The block was copied to the destination."],
};
/** The source revision changed or the selected block could no longer be found. */
export const BLOCK_CHANGED: Reason = {
  title: "Page changed.",
  details: ["The block couldn't be moved."],
};
export const NOT_SAVED_YET: Reason = { title: "Page not saved yet.", details: [] };

/** Undo restored the source but left a copy at the destination. */
export const staysInBoth = (place: string): Reason => ({
  title: "Copy still at destination.",
  details: ["The block is back on this page.", `A copy remains in “${place}”.`],
});

/** Explain why the move couldn't be undone. */
export function notUndone({ code }: Extract<UndoAnswer, { state: "failed" }>["error"]): Reason {
  switch (code) {
    case "changed":
      return { title: "A page changed.", details: ["The move can't be undone."] };
    case "deleted":
      return {
        title: "Saved text cleared.",
        details: ["Undo needs the saved text to restore the page."],
      };
    case "too-old":
      return {
        title: "Undo period expired.",
        details: ["Block moves can be undone for up to 7 days."],
      };
    default:
      return { title: "Move not undone.", details: [] };
  }
}

/**
 * Return the reason the move failed, or null if the block reached its destination. A block left in
 * both places has its own message. `page` names the source page. `asNewPage` is true for a folder,
 * Collection or Nest root.
 */
export function notMoved(
  answer: MoveBlocksAnswer,
  page: string,
  { name, asNewPage }: { name: string; asNewPage: boolean },
): Reason | null {
  const about = (side: "source" | "target") => {
    if (side === "source") return { what: "Page", details: [`Page: “${page}”`] };
    const what = asNewPage ? "Destination" : "Page";
    return { what, details: [`${what}: “${name}”`] };
  };
  switch (answer.status) {
    case "moved":
    case "in-both":
      return null;
    case "source-changed":
    case "no-such-blocks":
      return BLOCK_CHANGED;
    case "cant-remove":
      return { title: "Can't safely remove block.", details: [] };
    case "same-page":
      return { title: "Block already on this page.", details: [] };
    case "cant-add":
      return { title: "Can't safely add block.", details: [`Destination: End of “${name}”`] };
    case "changed-again": {
      const { what, details } = about(answer.page);
      return { title: `${what} keeps changing.`, details };
    }
    case "read-only": {
      const { what, details } = about(answer.page);
      return { title: `${what} is read-only.`, details };
    }
    case "not-permitted":
      return { title: "Permission denied.", details: about(answer.page).details };
  }
}
