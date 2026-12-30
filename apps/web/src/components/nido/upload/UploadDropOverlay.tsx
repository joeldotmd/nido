import { UiIcon } from "@nido/ui";
import { createPortal } from "react-dom";

/** How far the highlight sits inside the area it covers. */
const INSET = 8;

/**
 * Says where files dragged over `area` would upload, on a label at the bottom of the part of it
 * that's on screen. With `highlight` the area is highlighted too; without it, something inside is,
 * such as a folder's card. The drag goes through the overlay to what's under it.
 */
export function UploadDropOverlay({
  area,
  folderName,
  highlight,
}: {
  area: HTMLElement | null;
  folderName: string;
  highlight: boolean;
}) {
  if (!area) return null;
  const { top, left, width, height } = area.getBoundingClientRect();
  return createPortal(
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-40"
      style={{ top, left, width, height }}
    >
      {highlight ? (
        <div className="nido-drop-target rounded-nested absolute" style={{ inset: INSET }} />
      ) : null}
      <div className="absolute inset-x-0 bottom-6 flex justify-center">
        <span className="bg-primary text-primary-foreground text-control shadow-nido-floating rounded-control inline-flex items-center gap-(--drop-label-gap) px-(--drop-label-padding-x) py-(--drop-label-padding-y) font-medium">
          <UiIcon icon="ui.action.upload-files" size="text" className="text-current" />
          Upload to “{folderName}”
        </span>
      </div>
    </div>,
    document.body,
  );
}
