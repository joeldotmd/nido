import type { ItemSummary } from "@nido/core/content-contract";
import { useRef } from "react";
import { useIdentifyItem, useNameSearch, usePages } from "@/api/content-queries";
import { readingOf } from "@/api/readings";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { useShowHidden } from "../use-show-hidden";
import { useWorkspace } from "../workspace-context";
import type { PickedPage } from "./link-box-edit";
import type { PagesFound } from "./use-marked-page";
import type { ItemLinkTarget, PageLinks } from "./page-document-to-tiptap";
import { pageLinkHref, pageLinkText, pagesBeforeLetter } from "./page-search";

/** How long typing pauses before the Nest is searched, in milliseconds, as in the sidebar. */
const SEARCH_DELAY = 200;

/**
 * Null while `query` is null, when the search is closed, and until the first answer. With no
 * letters it's the Pages open in tabs, then the Pages list. The last answer stays until the next,
 * so the list doesn't empty between letters, and carries its own query so it isn't taken for the
 * newer letters'.
 */
export function usePageSearch(query: string | null, current: string): PagesFound | null {
  const { nest, openTabs } = useWorkspace();
  const [showHidden] = useShowHidden();
  const typed = query?.trim() ?? null;
  const name = useDebouncedValue(typed ?? "", SEARCH_DELAY);
  const search = useNameSearch(nest.id, name, { showHidden, type: "page" });
  // The Pages list is a long read: only while it shows, with no letters typed yet.
  const pages = usePages(nest.id, { showHidden, enabled: typed === "" });
  const last = useRef<PagesFound | null>(null);
  if (typed === null) {
    // A search opened again starts with no answer of the last one's.
    last.current = null;
    return null;
  }
  let found: PagesFound | null = null;
  if (typed === "") {
    const listed = pages.data?.groups.flatMap((group) => group.pages);
    if (listed !== undefined) {
      found = { query: "", pages: pagesBeforeLetter(openTabs(), listed, current) };
    }
  } else if (name === typed && search.data !== undefined && !search.isPlaceholderData) {
    found = { query: name, pages: search.data.items };
  }
  if (found !== null) last.current = found;
  return found ?? last.current;
}

/**
 * Returns what a link to a found Page writes: its path from the Page at `current`, and its ID. A
 * Page without an ID gets one first, through the identify request.
 */
export function useLinkToPage(current: string, links: PageLinks) {
  const { nest } = useWorkspace();
  const identify = useIdentifyItem();
  return async (item: ItemSummary): Promise<{ href: string; page: PickedPage }> => {
    const id =
      item.id ??
      (await identify.mutateAsync({ nestId: nest.id, path: item.path, seen: readingOf(item) })).id;
    const target: ItemLinkTarget = {
      kind: "item",
      nestId: nest.id,
      path: item.path,
      id,
      fragment: null,
    };
    const { href: address, route } = links.item(target);
    return {
      href: pageLinkHref(current, item),
      page: { name: pageLinkText(item), path: item.path, id, address, route },
    };
  };
}
