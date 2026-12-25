import type { ItemSummary } from "@nido/core/content-contract";
import { useRef, useState } from "react";
import { tabPart, useTabPart } from "../tab-places";

/** Where each tab's video or audio was left: its time, and what its Loop control chose. */
export const mediaPlaces = tabPart<{ time: number; loop: boolean | null }>();

/**
 * Where a video or audio file was left in its tab: its time and Loop choice. `resumed` tells its
 * player to wait paused. The player passes the media element as its metadata loads and as its time
 * changes.
 */
export function useMediaPlace(item: ItemSummary) {
  const tabPlace = useTabPart(mediaPlaces, item.id ?? item.path);
  const [kept] = useState(() => tabPlace.kept());
  const [loopChoice, setLoopChoice] = useState(kept?.loop ?? null);
  const time = useRef(kept?.time ?? 0);
  // Until the file's metadata is in, its time is 0 and isn't kept.
  const loaded = useRef(false);

  return {
    resumed: kept !== null,
    loopChoice,
    setLoop(loop: boolean) {
      setLoopChoice(loop);
      tabPlace.keep({ time: time.current, loop });
    },
    onLoadedMetadata(media: HTMLMediaElement) {
      loaded.current = true;
      if (time.current > 0) media.currentTime = time.current;
    },
    onTimeUpdate(media: HTMLMediaElement) {
      if (!loaded.current) return;
      time.current = media.currentTime;
      tabPlace.keep({ time: time.current, loop: loopChoice });
    },
  };
}
