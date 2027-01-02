import type { TurnRecord } from "../contract";
import { itemAt, type LinkPlaces } from "./item-links";

/**
 * A file a reply changed. `path` is its item's path in the Nest, or null outside the Nest and while
 * the chat's places aren't known. `written` is the path from the chat's folder.
 */
export type ChangedItem = {
  path: string | null;
  written: string;
  added: number;
  removed: number;
};

/** Whether a file with this name is a Page: every Markdown file in a Nest is one. */
export const isPageName = (path: string) => /\.md$/iu.test(path);

/** The last part of a path. */
export const nameOf = (path: string) => path.split("/").at(-1) || path;

/** The path of the Page at `path`: a Page folder's `page.md` stands for the folder. */
export const pageAt = (path: string) => path.replace(/\/page\.md$/u, "");

/**
 * Splits the files a reply changed into Pages, which get cards, and other files, which get chips.
 * A Markdown file outside the Nest is no Page.
 */
export function changedItems(
  files: TurnRecord["files"],
  places: LinkPlaces | null,
): { pages: ChangedItem[]; others: ChangedItem[] } {
  const pages: ChangedItem[] = [];
  const others: ChangedItem[] = [];
  for (const { path: written, added, removed } of files) {
    const at = places && itemAt(`${places.folder}/${written}`, places);
    const path = at && pageAt(at);
    const isPage = isPageName(written) && (places === null || path !== null);
    (isPage ? pages : others).push({ path, written, added, removed });
  }
  return { pages, others };
}

/** `+4 −1`, and the same for a screen reader. */
export function lineWords({ added, removed }: Pick<ChangedItem, "added" | "removed">) {
  const lines = (count: number) => `${count.toLocaleString()} ${count === 1 ? "line" : "lines"}`;
  return {
    shown: `+${added.toLocaleString()} −${removed.toLocaleString()}`,
    spoken: `${lines(added)} added, ${lines(removed)} removed`,
  };
}
