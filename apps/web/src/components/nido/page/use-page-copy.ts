import type { ItemSummary } from "@nido/core/content-contract";
import { useRouter } from "@tanstack/react-router";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { useContext } from "react";
import { readPageDocument } from "@/api/content-queries";
import type { ItemActions } from "../item-actions";
import { useEntryFor, useTrashedPlace } from "../trash/trashed-place";
import { WorkspaceContext } from "../workspace-context";
import type { Blocks } from "./block-actions";
import type { PageCopies } from "./page-copy";
import type { WrittenAs } from "./page-edits";
import { pageLinksOf } from "./use-page-links";

/** Check whether the browser exposes both the clipboard and `ClipboardItem`. */
export const canCopyPages = () => "clipboard" in navigator && typeof ClipboardItem !== "undefined";

/**
 * Create the clipboard item during the click, before the browser stops treating the request as a
 * user action. Include HTML and Markdown for Copy, or just the words for Copy as plain text.
 */
function write(copies: Promise<PageCopies>, as: "contents" | "plain-text"): void {
  const blob = (type: string, read: (page: PageCopies) => string) =>
    copies.then((page) => new Blob([read(page)], { type }));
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

/** Copy the selected blocks as HTML and Markdown. */
export function copyBlocks(doc: ProseMirrorNode, blocks: Blocks, writtenAs: WrittenAs): void {
  write(
    import("./page-copy").then(({ blockCopies }) => blockCopies(doc, blocks, writtenAs)),
    "contents",
  );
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
    "copy-contents": { onSelect: () => write(copies(), "contents") },
    "copy-plain-text": { onSelect: () => write(copies(), "plain-text") },
  };
}
