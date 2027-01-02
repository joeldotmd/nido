import { nameOf } from "@nido/chats/client";
import type { ItemLinkActions, ShownItem } from "@nido/chats/screens";
import type { ItemFacts } from "@nido/core/content-contract";
import { useQuery } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { itemFactsQuery } from "@/api/item-facts";
import {
  contentKind,
  formatItemDate,
  formatItemSize,
  itemTitle,
  itemTypeLabel,
} from "../nido/item-labels";
import { ItemIcon } from "../nido/ItemIcon";
import { itemsText } from "../nido/several/several-sentences";
import { useWorkspace } from "../nido/workspace-context";

/** Gives a reply's card, chip or link the item at `path` as it is now, in the app's words. */
export function ReplyItem({ path, read, children }: ComponentProps<ItemLinkActions["Item"]>) {
  const { nest } = useWorkspace();
  const { data } = useQuery({ ...itemFactsQuery(nest.id, path), enabled: read });
  return children(shownItem(path, data ?? null));
}

function shownItem(path: string, facts: ItemFacts | null): ShownItem {
  if (facts === null || "missing" in facts) {
    const name = nameOf(path);
    // A Page shows its own icon, and a name without an ending is most often a folder's Page.
    const kind = /\.md$/iu.test(name) || !name.includes(".") ? "page" : "file";
    const inTrash = facts && (facts.trash ?? facts.insideTrashed);
    return {
      path,
      name,
      icon: <ItemIcon kind={kind} name={name} path={path} />,
      details: [],
      isPage: null,
      gone: facts && (inTrash ? "in-trash" : "missing"),
    };
  }
  const { summary, itemCount } = facts;
  const isCollection = summary.collectionLayout != null;
  const isFile = summary.kind === "file";
  return {
    path: summary.path,
    name: isFile ? summary.name : itemTitle(summary),
    icon: (
      <ItemIcon
        kind={contentKind(summary)}
        name={summary.name}
        path={summary.path}
        layout={summary.collectionLayout}
      />
    ),
    details: [
      isCollection ? "Collection" : itemTypeLabel(summary),
      ...(itemCount === undefined ? [] : [itemsText(itemCount)]),
      ...(isFile ? [formatItemSize(summary.size)] : []),
      formatItemDate(summary.modifiedAt),
    ],
    isPage: summary.kind === "page",
    gone: null,
  };
}
