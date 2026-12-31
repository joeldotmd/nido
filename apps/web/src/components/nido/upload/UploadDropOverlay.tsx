import { UiIcon } from "@nido/ui";
import { createPortal } from "react-dom";

/** How far the highlight sits inside the area it covers. */
const INSET = 8;

const ACTIONS = {
  upload: { icon: "ui.action.upload-files", label: "Upload to" },
  move: { icon: "ui.action.move", label: "Move to" },
  copy: { icon: "ui.action.copy", label: "Copy to" },
} as const;

/**
 * Show the move, copy, or upload destination at the bottom of the visible part of `area`. Set
 * `highlight` for a drop on the whole area. Otherwise the destination card or row highlights itself.
 * Let pointer events reach the items underneath.
 */
export function UploadDropOverlay({
  area,
  folderName,
  highlight,
  action = "upload",
}: {
  area: HTMLElement | null;
  folderName: string;
  highlight: boolean;
  action?: keyof typeof ACTIONS;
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
          <UiIcon icon={ACTIONS[action].icon} size="text" className="text-current" />
          {ACTIONS[action].label} “{folderName}”
        </span>
      </div>
    </div>,
    document.body,
  );
}
