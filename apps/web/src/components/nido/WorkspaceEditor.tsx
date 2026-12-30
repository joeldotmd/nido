import type { ItemSummary, ItemMode } from "@nido/core/content-contract";
import type { RefObject } from "react";
import type { KnownItem } from "./known-item";
import type { LayoutMode } from "./workspace-types";
import { CollectionMode } from "./collection/CollectionMode";
import { ContentsMode } from "./ContentsMode";
import { PageMode } from "./PageMode";
import { PreviewMode } from "./preview/PreviewMode";
import { SourceMode } from "./SourceMode";

/**
 * `item` in `mode`. `scrollRef` is the page's scrolling element, which Contents draws its rows in.
 * While the item loads (`item` null), the mode draws its shape from what's `known`: `top` says it's
 * the Nest's top folder, and a null `title` is a placeholder `titleLength` characters long.
 */
export function WorkspaceEditor({
  item,
  title,
  titleLength,
  top,
  known = null,
  layout,
  mode,
  scrollRef,
  onModeChange,
  onShowDetails,
}: {
  item: ItemSummary | null;
  title: string | null;
  titleLength: number;
  top: boolean;
  known?: KnownItem | null;
  layout: LayoutMode;
  mode: ItemMode;
  scrollRef: RefObject<HTMLDivElement | null>;
  onModeChange(mode: ItemMode): void;
  onShowDetails(item: ItemSummary): void;
}) {
  if (mode === "contents") {
    return (
      <ContentsMode
        folder={item}
        title={title}
        titleLength={titleLength}
        top={top}
        known={known}
        layout={layout}
        scrollRef={scrollRef}
        onShowDetails={onShowDetails}
      />
    );
  }
  if (mode === "collection") {
    return (
      <CollectionMode item={item} known={known} scrollRef={scrollRef} onModeChange={onModeChange} />
    );
  }
  if (mode === "preview") {
    return <PreviewMode item={item} title={title} known={known} />;
  }
  if (mode === "source") return <SourceMode item={item} title={title} known={known} />;
  return (
    <PageMode
      item={item}
      title={title}
      known={known}
      scrollRef={scrollRef}
      onModeChange={onModeChange}
    />
  );
}
