import type { ItemSummary } from "@nido/core/content-contract";

/** A Page as the API lists it: a Markdown file, or with `folder` a Page folder. */
export function pageSummary(path: string, folder = false): ItemSummary {
  const name = path.split("/").pop() ?? path;
  return {
    kind: "page",
    name,
    title: folder ? name : null,
    path,
    id: null,
    pageRepresentation: folder ? "page-container" : "standalone-markdown",
    role: null,
    size: folder ? null : 10,
    modifiedAt: "2026-12-17T00:00:00.000Z",
    createdAt: null,
    mediaType: folder ? null : "text/markdown",
    modes: [],
    preview: null,
    canContain: folder,
    repository: null,
    hidden: { gitIgnored: false, revealedBy: null },
    issues: [],
  };
}
