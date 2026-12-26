import type { ItemKind } from "@nido/core/content-contract";
import { useRouter } from "@tanstack/react-router";
import { useMemo } from "react";
import { rawUrl } from "@/api/raw-url";
import { baseName } from "@/lib/nest-path";
import { itemLink } from "@/routes/item-address";
import { useEntryFor } from "../trash/trashed-place";
import { useWorkspace } from "../workspace-context";
import { fragmentId, type ItemLinkTarget, type PageLinks } from "./page-document-to-tiptap";

/**
 * The kind an address names for a linked path. The link doesn't say, and the kind is only part of
 * the address's title, which the item's page corrects when it opens.
 */
function guessKind(path: string): ItemKind {
  if (path.endsWith(".md")) return "page";
  return baseName(path).includes(".") ? "file" : "container";
}

/**
 * Where a Nest's Page links and images go, given the router and the Nest. A trashed Page's own
 * pictures come from the trash (`entryFor`); anything else from the Nest.
 */
export function pageLinksOf(
  router: ReturnType<typeof useRouter>,
  nest: { id: string; param: string },
  entryFor: (path: string) => string | undefined,
): PageLinks {
  return {
    item(target: ItemLinkTarget) {
      const { path, id, fragment } = target;
      const link = itemLink(nest.param, { kind: guessKind(path), name: baseName(path), path, id });
      const location = router.buildLocation({
        ...link,
        hash: fragment ? fragmentId(fragment) : undefined,
      });
      return { href: location.publicHref, route: location.href };
    },
    raw: (path: string) => rawUrl(nest.id, path, { entry: entryFor(path) }),
  };
}

/** Where the open Nest's Page links and images go (`pageLinksOf`). */
export function usePageLinks(): PageLinks {
  const router = useRouter();
  const { nest, nestParam } = useWorkspace();
  const entryFor = useEntryFor();
  return useMemo(
    () => pageLinksOf(router, { id: nest.id, param: nestParam }, entryFor),
    [router, nest.id, nestParam, entryFor],
  );
}
