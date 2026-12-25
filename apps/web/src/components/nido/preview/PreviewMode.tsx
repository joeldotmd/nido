import type { ItemSummary } from "@nido/core/content-contract";
import { useState } from "react";
import { useDataSource } from "@/api/data-source";
import { cn } from "@/lib/utils";
import type { KnownItem } from "../known-item";
import { FramePlaceholder } from "../FramePlaceholder";
import { usePlaceholders } from "../page-loading";
import { FileCard } from "./FileCard";
import { isFramed, PreviewViewer } from "./preview-viewers";
import { CenteredCard } from "./viewer-common";

/**
 * The title is kept for screen readers only. A file Preview draws (`isFramed`) stays behind one
 * placeholder until it's drawn, or found it can't be. While `item` is null, what's `known` of it
 * says which placeholder shows. Any other file gets the file card, as does an HTML file where no
 * API can seal it, as on `/demo`.
 */
export function PreviewMode({
  item,
  title,
  known = null,
}: {
  item: ItemSummary | null;
  title: string | null;
  known?: KnownItem | null;
}) {
  const { sealedHtml } = useDataSource();
  // The file the frame has drawn, or found it can't. A change to the file on disk keeps it drawn.
  const [drawnPath, setDrawnPath] = useState<string | null>(null);
  const waits = item !== null && isFramed(item.preview, sealedHtml);
  const placeholders = usePlaceholders(item === null || (waits && drawnPath !== item.path));
  const preview = item ? item.preview : (known?.modes?.preview ?? null);
  const name = title ?? item?.name ?? null;
  return (
    // It fills the page's area, which then keeps no space for a scrollbar (`WorkspacePage`).
    <div data-fills-area className="relative h-full w-full">
      {name !== null && <h1 className="sr-only">{name}</h1>}
      {/* The viewer loads under its placeholder, hidden until the placeholder goes. */}
      {item !== null && (
        <div className={cn("absolute inset-0", placeholders && "invisible")}>
          <PreviewViewer
            item={item}
            sealedHtml={sealedHtml}
            onDrawn={() => setDrawnPath(item.path)}
          />
        </div>
      )}
      {placeholders &&
        (isFramed(preview, sealedHtml) ? (
          <FramePlaceholder />
        ) : (
          <CenteredCard>
            <FileCard item={null} known={known ?? undefined} />
          </CenteredCard>
        ))}
    </div>
  );
}
