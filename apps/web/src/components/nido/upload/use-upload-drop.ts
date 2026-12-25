import type { ItemSummary } from "@nido/core/content-contract";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { useFolder } from "@/api/content-queries";
import { useShowHidden } from "../use-show-hidden";
import { useWorkspace } from "../workspace-context";
import { carriesFiles } from "./dropped-files";
import { holdsItems } from "./picked-files";
import { useUploads } from "./UploadProvider";

/** How long the pointer stays over a closed folder, with files, before it opens. */
export const DROP_OPEN_DELAY_MS = 500;

/** Where a drop at one place in an area would upload. */
export type DropSpot = {
  /** The folder, folder Page, Project or Nest top the files upload into. */
  folder: ItemSummary;
  /** Opens the closed folder under the pointer, once it has stayed there a moment. */
  open?: { path: string; run(): void } | undefined;
};

/**
 * Drag and drop to upload over one area. `spotAt` says where a drop on the element under the
 * pointer uploads, or null where it can't. Only files dragged in from the system count, and where
 * nothing can be uploaded, such as in the demo, nothing is a target. Returns the folder a drop
 * would upload into now, to highlight, and `handlers`, or `captureHandlers`, which take the drag
 * first.
 */
export function useUploadDrop(spotAt: (element: Element) => DropSpot | null) {
  const uploads = useUploads();
  const [target, setTarget] = useState<ItemSummary | null>(null);
  // Enters and leaves of the area and everything in it: it's left once they balance.
  const depth = useRef(0);
  const opening = useRef<{ path: string; timer: number } | null>(null);

  const stopOpening = () => {
    if (opening.current) window.clearTimeout(opening.current.timer);
    opening.current = null;
  };
  const clear = () => {
    depth.current = 0;
    stopOpening();
    setTarget(null);
  };
  useEffect(() => () => stopOpening(), []);

  /** The spot under the pointer, or null when a drop there can't upload. */
  const spotFor = (event: DragEvent) =>
    uploads && carriesFiles(event.dataTransfer) && event.target instanceof Element
      ? spotAt(event.target)
      : null;

  const over = (event: DragEvent) => {
    const spot = spotFor(event);
    if (!spot) {
      stopOpening();
      setTarget(null);
      return;
    }
    // Taken, so the drop lands here and the pointer shows a copy.
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setTarget((current) => (current?.path === spot.folder.path ? current : spot.folder));
    if (spot.open?.path !== opening.current?.path) {
      stopOpening();
      const open = spot.open;
      if (open) {
        opening.current = {
          path: open.path,
          timer: window.setTimeout(() => {
            opening.current = null;
            open.run();
          }, DROP_OPEN_DELAY_MS),
        };
      }
    }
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
 * Over a list of items, a row marked `data-drop-path` takes the drop when its item can hold
 * others; other rows and headings don't. The list's empty space is the Nest's top.
 */
export function useListUploadDrop(items: readonly ItemSummary[]) {
  const { nest } = useWorkspace();
  const [showHidden] = useShowHidden();
  const top = useFolder(nest.id, ".", { showHidden }).data?.parent ?? null;
  return useUploadDrop((element) => {
    const row = element.closest<HTMLElement>("[data-drop-path], h2");
    if (!row) return top && holdsItems(top) ? { folder: top } : null;
    const item = items.find((candidate) => candidate.path === row.dataset.dropPath);
    return item && holdsItems(item) ? { folder: item } : null;
  });
}
