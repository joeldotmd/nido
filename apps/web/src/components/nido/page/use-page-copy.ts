import type { ItemSummary } from "@nido/core/content-contract";
import { useRouter } from "@tanstack/react-router";
import { useContext } from "react";
import { readPageDocument } from "@/api/content-queries";
import type { ItemActions } from "../item-actions";
import { useEntryFor, useTrashedPlace } from "../trash/trashed-place";
import { WorkspaceContext } from "../workspace-context";
import type { PageCopies } from "./page-copy";
import { pageLinksOf } from "./use-page-links";

/** Whether this browser can copy a Page: it has a clipboard that takes HTML as well as text. */
const canCopyPages = () => "clipboard" in navigator && typeof ClipboardItem !== "undefined";

/**
 * Copies the Page `copies` will give: with its formatting, as HTML and as Markdown for apps that
 * take only text, or as its words only. The clipboard item is made at once, as the browser wants
 * it made while the menu's click still counts.
 */
function copyPage(copies: Promise<PageCopies>, as: "contents" | "plain-text"): void {
  const blob = (type: string, write: (page: PageCopies) => string) =>
    copies.then((page) => new Blob([write(page)], { type }));
  const item =
    as === "contents"
      ? new ClipboardItem({
          "text/html": blob("text/html", (page) => page.html),
          "text/plain": blob("text/plain", (page) => page.markdown),
        })
      : new ClipboardItem({ "text/plain": blob("text/plain", (page) => page.plainText) });
  // A refused copy changes nothing, so there's nothing to undo or say.
  navigator.clipboard.write([item]).catch(() => undefined);
}

/**
 * Copy Page contents and Copy as plain text, for a Page in a Nest, where this browser can copy
 * them. Both copy what the Page shows: unsaved edits too, else the file as it is now. Not in the
 * trash.
 */
export function usePageCopyActions(item: ItemSummary | null | undefined): ItemActions {
  const workspace = useContext(WorkspaceContext);
  // Get the router during render. Build links only if a copy action needs the saved Page.
  const router = useRouter({ warn: false });
  const entryFor = useEntryFor();
  const trashed = useTrashedPlace();
  if (!item || item.kind !== "page" || !workspace || trashed || !canCopyPages()) return {};
  const { nest, nestParam } = workspace;
  const copies = () =>
    import("./page-copy").then(({ pageCopies }) =>
      pageCopies(
        { nestId: nest.id, id: item.id, path: item.path },
        () => readPageDocument(nest.id, item.path),
        () => pageLinksOf(router, { id: nest.id, param: nestParam }, entryFor),
      ),
    );
  return {
    "copy-contents": { onSelect: () => copyPage(copies(), "contents") },
    "copy-plain-text": { onSelect: () => copyPage(copies(), "plain-text") },
  };
}
