import type { ItemSummary } from "@nido/core/content-contract";
import { useRef, useState, type DragEvent, type RefObject } from "react";
import { useFolder } from "@/api/content-queries";
import { useHoverOpen, type DropSpot } from "../drag/drop-spot";
import { useEdgeScroll } from "../drag/edge-scroll";
import { useShowHidden } from "../use-show-hidden";
import { useWorkspace } from "../workspace-context";
import { carriesFiles } from "./dropped-files";
import { holdsItems } from "./picked-files";
import { useUploads } from "./UploadProvider";

/** The list to scroll and the distance in pixels from either edge that starts scrolling. */
type DropEdges = { list: RefObject<HTMLElement | null>; size: number };

/**
 * Drag and drop to upload over one area. `spotAt` says where a drop on the element under the
 * pointer uploads, or null where it can't. Only files dragged in from the system count, and where
 * nothing can be uploaded, such as in the demo, nothing is a target. Returns the folder a drop
 * would upload into now, to highlight, and `handlers`, or `captureHandlers`, which take the drag
 * first.
 *
 * With `edges`, dragging files within one row of the top or bottom scrolls the list.
 */
export function useUploadDrop(spotAt: (element: Element) => DropSpot | null, edges?: DropEdges) {
  const uploads = useUploads();
  const [target, setTarget] = useState<ItemSummary | null>(null);
  // Enters and leaves of the area and everything in it: it's left once they balance.
  const depth = useRef(0);
  const pointer = useRef({ x: 0, y: 0 });
  const hover = useHoverOpen();
  const show = (spot: DropSpot | null) => {
    hover.over(spot?.open);
    setTarget((current) =>
      current?.path === spot?.folder.path ? current : (spot?.folder ?? null),
    );
  };
  // Check the destination again because the rows moved under the pointer.
  const scroll = useEdgeScroll(() => {
    hover.stop();
    const element = document.elementFromPoint(pointer.current.x, pointer.current.y);
    show(element && edges?.list.current?.contains(element) ? spotAt(element) : null);
  });
  const clear = () => {
    depth.current = 0;
    hover.stop();
    scroll.stop();
    setTarget(null);
  };

  /** The spot under the pointer, or null when a drop there can't upload. */
  const spotFor = (event: DragEvent) =>
    uploads && carriesFiles(event.dataTransfer) && event.target instanceof Element
      ? spotAt(event.target)
      : null;

  const over = (event: DragEvent) => {
    const spot = spotFor(event);
    if (uploads && edges?.list.current && carriesFiles(event.dataTransfer)) {
      pointer.current = { x: event.clientX, y: event.clientY };
      scroll.at(edges.list.current, event.clientY, edges.size);
    }
    show(spot);
    if (!spot) return;
    // Taken, so the drop lands here and the pointer shows a copy.
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handlers = {
    onDragEnter(event: DragEvent) {
      if (!carriesFiles(event.dataTransfer)) return;
      depth.current += 1;
      over(event);
    },
    onDragOver: over,
    onDragLeave(event: DragEvent) {
      if (!carriesFiles(event.dataTransfer)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) clear();
    },
    onDrop(event: DragEvent) {
      const spot = spotFor(event);
      clear();
      if (!spot || !uploads) return;
      event.preventDefault();
      uploads.drop(spot.folder, event.dataTransfer);
    },
  };
  // The same in the capture phase, where a drag they take never reaches what's under the pointer:
  // for an area, such as a Page's editor, whose own handling of a drop would come first.
  const taking =
    (handle: (event: DragEvent) => void) =>
    (event: DragEvent): void => {
      const takes = spotFor(event) !== null;
      handle(event);
      if (takes) event.stopPropagation();
    };
  const captureHandlers = {
    onDragEnterCapture: taking(handlers.onDragEnter),
    onDragOverCapture: taking(handlers.onDragOver),
    onDragLeaveCapture: taking(handlers.onDragLeave),
    onDropCapture: taking(handlers.onDrop),
  };

  return { target, handlers, captureHandlers };
}

/**
 * A row with `data-drop-path` accepts uploads if it can hold items. Other rows and headings ignore
 * drops. Dropping in empty space uploads to the top of the Nest. Return `spotAt` so items dragged
 * within the app use the same destinations.
 */
export function useListUploadDrop(items: readonly ItemSummary[], edges: DropEdges) {
  const { nest } = useWorkspace();
  const [showHidden] = useShowHidden();
  const top = useFolder(nest.id, ".", { showHidden }).data?.parent ?? null;
  const spotAt = (element: Element): DropSpot | null => {
    const row = element.closest<HTMLElement>("[data-drop-path], h2");
    if (!row) return top && holdsItems(top) ? { folder: top } : null;
    const item = items.find((candidate) => candidate.path === row.dataset.dropPath);
    return item && holdsItems(item) ? { folder: item } : null;
  };
  return { ...useUploadDrop(spotAt, edges), spotAt };
}
