import { parseTitleAndId } from "@nido/core/addresses";
import type { QueryClient } from "@tanstack/react-query";
import { folderQuery, itemByIdQuery, itemByPathQuery, nestQuery } from "@/api/content-queries";
import { SIDEBAR_BESIDE_PAGE } from "@/components/nido/sidebar-overlay";
import { showsHidden } from "@/components/nido/use-show-hidden";
import { startsOpen } from "@/components/nido/use-side-panels";
import type { NidoRouter } from "./router";

/**
 * Starts the reads that the address decides, while the app still waits for the settings: the
 * Nest, the item the address names, by ID or by path, and the Nest's top folder when something on
 * the first screen lists it. The pages read the same queries once they draw, so they find these
 * answers in memory or already on their way.
 */
export function startFirstReads(queryClient: QueryClient, router: NidoRouter) {
  const { pathname, search } = router.latestLocation;
  const matches = router.matchRoutes(pathname, search);
  const nestSegment = matches.find((match) => match.routeId === "/n/$nest")?.params.nest;
  const nestId = nestSegment === undefined ? undefined : parseTitleAndId(nestSegment)?.id;
  if (nestId === undefined) return;
  void queryClient.prefetchQuery(nestQuery(nestId));

  const page = matches.at(-1);
  let item = false;
  if (page?.routeId === "/n/$nest/$kind/$titleId") {
    const id = parseTitleAndId(page.params.titleId)?.id;
    if (id !== undefined) void queryClient.prefetchQuery(itemByIdQuery(id));
    item = true;
  } else if (page?.routeId === "/n/$nest/open") {
    void queryClient.prefetchQuery(itemByPathQuery(nestId, page.search.path));
    item = true;
  }
  // The top page lists it; beside an item, the Explorer does, when the sidebar starts open beside
  // the page. Over the page, it starts closed and reads nothing.
  const explorerShown = startsOpen("left", window.matchMedia(SIDEBAR_BESIDE_PAGE).matches);
  if (page?.routeId === "/n/$nest/" || (item && explorerShown)) {
    void queryClient.prefetchQuery(folderQuery(nestId, ".", { showHidden: showsHidden() }));
  }
}
