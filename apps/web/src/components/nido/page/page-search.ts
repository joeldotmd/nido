import type { ItemSummary } from "@nido/core/content-contract";
import { sourcePath } from "../item-labels";

/**
 * The Pages listed before a letter is typed: those open in `tabs`, in the tabs' order, then the
 * rest of `listed`. It leaves out `current`, the Page typed in, and shows no Page twice.
 */
export function pagesBeforeLetter(
  tabs: readonly { path: string | null }[],
  listed: readonly ItemSummary[],
  current: string,
): ItemSummary[] {
  const byPath = new Map(listed.map((page) => [page.path, page]));
  const shown = new Set<string>([current]);
  const pages: ItemSummary[] = [];
  const add = (page: ItemSummary | undefined) => {
    if (page === undefined || shown.has(page.path)) return;
    shown.add(page.path);
    pages.push(page);
  };
  for (const tab of tabs) if (tab.path !== null) add(byPath.get(tab.path));
  for (const page of listed) add(page);
  return pages;
}

/** The Markdown file of the Page at `path`: a Page folder's is its `page.md`. */
function pageFile(path: string): string {
  if (path.endsWith(".md")) return path;
  return path === "." ? "page.md" : `${path}/page.md`;
}

/** What a link's destination can't hold as written, escaped as Core escapes it. */
const UNSAFE = /[%#?<>\\()\s]/gu;

function percentEncoded(character: string): string {
  const code = character.codePointAt(0) ?? 0;
  return code < 0x80
    ? `%${code.toString(16).toUpperCase().padStart(2, "0")}`
    : encodeURIComponent(character);
}

/**
 * The path from the folder of the Page at `from` to `page`'s Markdown file, escaped as a Markdown
 * link writes it.
 */
export function pageLinkHref(from: string, page: ItemSummary): string {
  const fromFolder = pageFile(from).split("/").slice(0, -1);
  const to = sourcePath(page).split("/");
  let shared = 0;
  while (
    shared < fromFolder.length &&
    shared < to.length - 1 &&
    fromFolder[shared] === to[shared]
  ) {
    shared += 1;
  }
  const up = fromFolder.slice(shared).map(() => "..");
  const down = to.slice(shared).map((segment) => segment.replace(UNSAFE, percentEncoded));
  return [...up, ...down].join("/");
}

/** The text a link to `page` shows: its name, without `.md`. */
export const pageLinkText = (page: ItemSummary) => page.name.replace(/\.md$/iu, "");
