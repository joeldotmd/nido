import type {
  ContentTraversalSummary,
  ContentTreeEvent,
  ContentTreeNode,
  DiscoveryEntry,
} from "./types.js";

/**
 * Count only matching rows and their ancestors in the summary. Limits still reflect the full
 * traversal.
 */
export async function* matchingContentTreeEvents(
  walk: { tree: ContentTreeNode; summary: ContentTraversalSummary },
  matches: (entry: DiscoveryEntry) => Promise<boolean>,
): AsyncGenerator<ContentTreeEvent> {
  const kept = await keepMatching(walk.tree, matches);
  const counts = { emittedEntries: 0, shownIgnoredEntries: 0, prunedRepositories: 0 };
  for (const event of contentTreeEvents(kept, 0, true, [])) {
    counts.emittedEntries += 1;
    if (event.kind === "entry" && event.ignored) counts.shownIgnoredEntries += 1;
    // The walk never opens a repository below the top, so one kept here counts as pruned. A
    // Git-ignored one is a leaf like any ignored folder, so it isn't counted.
    if (
      event.kind === "entry" &&
      event.depth > 0 &&
      !event.ignored &&
      isRepositoryRoot(event.entry)
    ) {
      counts.prunedRepositories += 1;
    }
    yield event;
  }
  yield { kind: "summary", summary: { ...walk.summary, ...counts } };
}

function isRepositoryRoot(entry: DiscoveryEntry): boolean {
  return "kind" in entry && entry.repository?.kind === "git";
}

/** `node` with only the items that `matches` and the folders that lead to them. */
async function keepMatching(
  node: ContentTreeNode,
  matches: (entry: DiscoveryEntry) => Promise<boolean>,
): Promise<ContentTreeNode> {
  const children: ContentTreeNode[] = [];
  for (const child of node.children) {
    const kept = await keepMatching(child, matches);
    if (kept.children.length > 0 || (await matches(child.entry))) children.push(kept);
  }
  return { ...node, children };
}

/** The entry events of an already-built tree, as the walk yields them. */
function* contentTreeEvents(
  node: ContentTreeNode,
  depth: number,
  isLastSibling: boolean,
  ancestorHasNextSibling: boolean[],
): Generator<ContentTreeEvent> {
  yield {
    kind: "entry",
    entry: node.entry,
    depth,
    ignored: node.ignored ?? false,
    revealedBy: node.revealedBy ?? null,
    isLastSibling,
    ancestorHasNextSibling,
  };
  const childAncestorHasNextSibling =
    depth === 0 ? ancestorHasNextSibling : [...ancestorHasNextSibling, !isLastSibling];
  for (const [index, child] of node.children.entries()) {
    yield* contentTreeEvents(
      child,
      depth + 1,
      index === node.children.length - 1,
      childAncestorHasNextSibling,
    );
  }
}
