import type { ItemMode, ItemSummary, PageDocument } from "@nido/core/content-contract";
import { Button } from "@nido/ui";
import type { ReactNode } from "react";
import { useSettings } from "@/settings/settings-context";
import { sourcePath } from "../item-labels";
import { FileCard } from "../preview/FileCard";
import { tabPart, useTabChoice } from "../tab-places";
import { countBlocks } from "./page-document-to-tiptap";

const count = new Intl.NumberFormat();

/**
 * Each tab remembers which page was opened with Open anyway. Use the page ID when available and the
 * path otherwise.
 */
const openedAnyway = tabPart<string>();

/**
 * Return a warning card if the block count exceeds `pages.warnAboveBlocks`. Return null to show the
 * page. Missing settings or a zero limit disable the warning. To defer counting blocks, pass
 * `undefined` for `document` until the page is ready to display.
 */
export function useLargePage(
  item: ItemSummary | null,
  document: PageDocument | undefined,
  onModeChange: (mode: ItemMode) => void,
): ReactNode {
  const { snapshot } = useSettings();
  // Open anyway applies only to this page in this tab. The choice survives tab switches and, for
  // pages with an ID, moves and renames.
  const page = item && (item.id ?? item.path);
  const [forcedPage, setForcedPage] = useTabChoice(openedAnyway, page);
  const warnAbove = snapshot?.values["pages.warnAboveBlocks"] ?? 0;
  // Skip the block count if the warning is disabled or Open anyway was already chosen for this
  // page.
  if (!item || !document || warnAbove <= 0 || forcedPage === page) return null;
  const blocks = countBlocks(document.blocks);
  if (blocks <= warnAbove) return null;
  return (
    <FileCard
      item={item}
      downloadPath={sourcePath(item)}
      message={`This page has ${count.format(blocks)} blocks, over the warning limit (${count.format(warnAbove)}). Opening it may be slow.`}
      actions={
        <>
          <Button onClick={() => setForcedPage(item.id ?? item.path)}>Open anyway</Button>
          <Button variant="outline" onClick={() => onModeChange("source")}>
            Open in Source mode
          </Button>
        </>
      }
    />
  );
}
