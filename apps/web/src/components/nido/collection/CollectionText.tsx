import type { ItemMode, ItemSummary, PageDocument } from "@nido/core/content-contract";
import { Button } from "@nido/ui";
import { useLocation } from "@tanstack/react-router";
import { useEffect, useMemo, useRef } from "react";
import { pageDocumentToTiptap } from "../page/page-document-to-tiptap";
import { PageEditor } from "../page/PageEditor";
import { useLargePage } from "../page/use-large-page";
import { usePageLinks } from "../page/use-page-links";
import { tabPart, useTabChoice } from "../tab-places";
import { textLine } from "./text-line";

/**
 * Each tab remembers whether the text was expanded and which URL fragment was active when that
 * choice was made.
 */
const textOpen = tabPart<{ open: boolean; hash: string }>();

/**
 * Preview the first line above the views unless the page is empty. Expand the text to read it or
 * switch to Page mode to edit it. Links to a block expand the text automatically. Large pages show
 * the same warning as in Page mode.
 */
export function CollectionText({
  item,
  document,
  onModeChange,
}: {
  item: ItemSummary;
  document: PageDocument;
  onModeChange(mode: ItemMode): void;
}) {
  const tabKey = item.id ?? item.path;
  const hash = useLocation({ select: (location) => location.hash });
  const [chosen, choose] = useTabChoice(textOpen, tabKey);
  // Expand the text when a link points to a different block, even if the text was collapsed at the
  // previous block.
  const open = hash !== "" && chosen?.hash !== hash ? true : (chosen?.open ?? false);
  const largePage = useLargePage(item, open ? document : undefined, onModeChange);
  const line = useMemo(() => textLine(document.blocks), [document.blocks]);
  const toggle = useRef<HTMLButtonElement>(null);
  // The button that was pressed goes away, so focus moves to the one in its place.
  const pressed = useRef(false);
  useEffect(() => {
    if (pressed.current) toggle.current?.focus();
    pressed.current = false;
  }, [open]);
  const set = (next: boolean) => {
    pressed.current = true;
    choose({ open: next, hash });
  };

  if (document.blocks.length === 0) return null;
  if (!open) {
    return (
      <button
        ref={toggle}
        type="button"
        aria-expanded={false}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring text-ui-base rounded-small block max-w-full truncate text-left outline-none focus-visible:ring-(length:--focus-ring-width) sm:max-w-2xl"
        onClick={() => set(true)}
      >
        {line || "Show page content"}
      </button>
    );
  }
  return (
    <div>
      {largePage ?? <AllText document={document} tabKey={tabKey} />}
      <Button
        ref={toggle}
        variant="link"
        size="sm"
        aria-expanded
        className="text-muted-foreground mt-2 -ml-1 h-auto px-1 py-0"
        onClick={() => set(false)}
      >
        Show less
      </Button>
    </div>
  );
}

function AllText({ document, tabKey }: { document: PageDocument; tabKey: string }) {
  const links = usePageLinks();
  const content = useMemo(() => pageDocumentToTiptap(document, links), [document, links]);
  return (
    <div className="nido-markdown">
      {/* Let the browser search both the text and the Collection items below it. */}
      <PageEditor content={content} tabKey={tabKey} searchable={false} />
    </div>
  );
}
