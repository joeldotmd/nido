import type { ItemSummary } from "@nido/core/content-contract";
import type { ReactNode, SyntheticEvent } from "react";

/** `onDrawn`: the browser has drawn the file, or found it can't, so its placeholder can go. */
export type ViewerProps = { item: ItemSummary; src: string; onDrawn(): void };

/** A file's width and height in CSS pixels, once the browser has read them. */
export type Size = { width: number; height: number };

/** `HTMLMediaElement.HAVE_METADATA`, the `readyState` once the browser has a file's metadata. */
const HAVE_METADATA = 1;

/**
 * Whether a video or audio player stopped fetching before it had the file's metadata, as with no
 * preload or a data saver.
 */
export function heldBack(media: HTMLMediaElement): boolean {
  return media.readyState < HAVE_METADATA;
}

/**
 * `onSuspend` for a video or audio player: one the browser holds back (`heldBack`) shows anyway, so
 * a tap can start it.
 */
export function drawnWhenHeldBack(onDrawn: () => void) {
  return (event: SyntheticEvent<HTMLMediaElement>) => {
    if (heldBack(event.currentTarget)) onDrawn();
  };
}

/** Which version of a file a viewer shows: another file, or this one changed on disk, differs. */
export function fileVersion(src: string, item: ItemSummary): string {
  return `${src}|${item.modifiedAt}|${item.size ?? ""}`;
}

/** The file card centered in the area, scrolling when the area is too short for it. */
export function CenteredCard({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="flex min-h-full items-center justify-center p-6">
        <div className="w-full max-w-2xl">{children}</div>
      </div>
    </div>
  );
}
