import type { AudioDetails, ItemSummary } from "@nido/core/content-contract";
import type { NidoSettings } from "@nido/core/settings-contract";
import { AUDIO_CONTROLS_DEFAULT } from "@nido/core/setting-choices";
import { useQuery } from "@tanstack/react-query";
import { TimeSlider } from "@videojs/react";
import { Audio } from "@videojs/react/audio";
import { useEffect, useEffectEvent, useState, type PointerEvent, type ReactNode } from "react";
import { useAudioDetails } from "@/api/content-queries";
import { audioCoverUrl } from "@/api/raw-url";
import { cn } from "@/lib/utils";
import { useSettings } from "@/settings/settings-context";
import { contentKind } from "../item-labels";
import { ItemIcon } from "../ItemIcon";
import { mediaCommand } from "../keyboard-shortcuts";
import { useWorkspace } from "../workspace-context";
import { FileCard } from "./FileCard";
import {
  AudioPlayer,
  runMediaKey,
  sharedParts,
  useMediaPlayer,
  useMediaStore,
} from "./media-controls";
import { atTop, ControlsBar, type ControlContext, type ControlPart } from "./PreviewControls";
import { usePreviewFrame } from "./PreviewFrame";
import { useIdleControls } from "./use-idle-controls";
import { useMediaPlace } from "./use-media-place";
import { CenteredCard, drawnWhenHeldBack, fileVersion, type ViewerProps } from "./viewer-common";
import { barHeights, decodePeaks, fitsWaveform } from "./waveform-peaks";
import { COMPACT_WIDTH, useAreaSize } from "./ZoomViewer";
import { useEntryFor } from "../trash/trashed-place";
import { useAddressSeen } from "../use-address-seen";

/** The waveform's bars and the gaps between them, in CSS pixels; flat bars are this tall too. */
const BAR_WIDTH = 2;
const BAR_GAP = 1;

/**
 * The Timeline is a waveform only when Audio timeline says so and the file is within Waveform
 * limit. Loop video and audio decides whether it loops, until its Loop control changes that. Shown
 * again in its tab, it waits paused where it was left. A file the browser can't play gets the file
 * card instead, with Download.
 */
export function AudioViewer({ item, src, onDrawn }: ViewerProps) {
  const version = fileVersion(src, item);
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === version) {
    return (
      <CenteredCard>
        <FileCard item={item} message="Unable to play this audio file." />
      </CenteredCard>
    );
  }
  return (
    <AudioPlayer key={version}>
      <PlayerArea
        item={item}
        src={src}
        version={version}
        onDrawn={onDrawn}
        onFailed={() => {
          setFailed(version);
          onDrawn();
        }}
      />
    </AudioPlayer>
  );
}

function PlayerArea({
  item,
  src,
  version,
  onDrawn,
  onFailed,
}: ViewerProps & {
  version: string;
  onFailed(): void;
}) {
  const { snapshot } = useSettings();
  const values = snapshot?.values;
  const position = values?.["preview.controlsPosition"] ?? "bottom-center";
  // Over video is for videos; audio's controls float.
  const chosenLayout = values?.["preview.controlsLayout"] ?? "floating";
  const layout = chosenLayout === "over-video" ? "floating" : chosenLayout;
  const docked = layout === "docked";
  const shownControls: readonly string[] =
    values?.["preview.controls"].audio ?? AUDIO_CONTROLS_DEFAULT;
  const artwork = values?.["preview.audioArtwork"] ?? "cover-art";
  const timeline = values?.["preview.audioTimeline"] ?? "waveform";
  const waveformLimit = (values?.["preview.waveformLimitMinutes"] ?? 20) * 60;
  const place = useMediaPlace(item);
  const loop = place.loopChoice ?? values?.["preview.loop"] ?? false;

  const { nest } = useWorkspace();
  const entry = useEntryFor()(item.path);
  const details = useAudioDetails(nest.id, item.path, {
    enabled: artwork === "cover-art" || timeline === "waveform",
    entry,
  });
  const frame = usePreviewFrame();
  const frameSize = useAreaSize(frame);
  // The room the controls needed when they last didn't fit. With less, the bar keeps only its
  // essentials, so it doesn't switch back and forth. Showing other controls starts afresh.
  const [crowded, setCrowded] = useState<{ controls: string; room: number } | null>(null);

  const store = useMediaStore();
  const playing = useMediaPlayer((state) => !state.paused);
  const duration = useMediaPlayer((state) => state.duration);
  const canChangeSpeed = useMediaPlayer((state) => state.playbackRateAvailability === "available");
  const idle = useIdleControls({
    enabled: !docked && (values?.["preview.hideControlsWhenIdle"] ?? true) && playing,
    delayMs: (values?.["preview.hideControlsDelay"] ?? 2) * 1000,
  });

  // Each announcement is a new element, so saying the same thing again is read again.
  const [announcement, setAnnouncement] = useState({ text: "", count: 0 });
  const announce = (text: string) =>
    setAnnouncement((current) => ({ text, count: current.count + 1 }));

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    idle.poke();
    // Only the frame's own keys: a key in the controls stays with them.
    if (event.target !== frame) return;
    const command = mediaCommand(event);
    if (command && runMediaKey(command, store, announce)) event.preventDefault();
  });

  useEffect(() => {
    if (!frame) return;
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    frame.addEventListener("keydown", listener);
    return () => frame.removeEventListener("keydown", listener);
  }, [frame]);

  // The waveform's length comes from the player once it knows it, or else from the file's tags.
  const seconds =
    Number.isFinite(duration) && duration > 0 ? duration : (details.data?.durationSeconds ?? null);
  // Over 50 MB, the thin bar from the start: nothing is downloaded for the waveform.
  const wantsWaveform = timeline === "waveform" && fitsWaveform(item.size, seconds, waveformLimit);
  const peaks = useQuery({
    queryKey: ["waveform", version],
    queryFn: ({ signal }) => decodePeaks(src, signal),
    enabled: wantsWaveform && seconds !== null,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  // Flat and dim until its peaks are ready; the thin bar when they can't be read.
  const waveform =
    wantsWaveform && !peaks.isError ? <WaveformTrack peaks={peaks.data ?? null} /> : null;

  const frameWidth = frameSize?.width ?? null;
  const controlsKey = `${layout} ${shownControls.join(" ")}`;
  const neededRoom = crowded?.controls === controlsKey ? crowded.room : 0;
  const compact = frameWidth !== null && (frameWidth < COMPACT_WIDTH || frameWidth < neededRoom);
  const context: ControlContext = {
    layout,
    compact,
    side: atTop(position) ? "bottom" : "top",
    hold: idle.hold,
  };
  const inBar = (id: string) => !compact && shownControls.includes(id);
  const shared = sharedParts(context, {
    inBar,
    loop,
    onLoop: place.setLoop,
    waveform,
    timelineClassName: compact ? undefined : "w-64",
  });
  const parts: ControlPart[] = [
    shared.play,
    shared.timeline,
    // Time is one of audio's essentials.
    { ...shared.time, inBar: true },
    shared.volume,
    ...(canChangeSpeed ? [shared.speed] : []),
    shared.loop,
  ];
  const controls = (
    <ControlsBar
      position={position}
      layout={layout}
      shown={idle.shown}
      parts={parts}
      hold={idle.hold}
      onCrowded={
        compact || frameWidth === null
          ? undefined
          : (lacking) => {
              // Skip stale width measurements after a resize. The next render checks the current
              // width.
              if (frame && frame.clientWidth !== frameWidth) return;
              setCrowded({ controls: controlsKey, room: frameWidth + Math.ceil(lacking) });
            }
      }
    />
  );

  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "mouse") idle.poke();
  };
  // A tap shows or hides the controls, as on any file.
  const onPointerUp = (event: PointerEvent) => {
    if (event.pointerType !== "mouse") idle.toggle();
  };
  const artworkArea = (
    <div
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      className="[container-type:size] relative min-h-0 flex-1"
    >
      <div className="absolute inset-4 flex flex-col items-center justify-center gap-3 overflow-hidden text-center">
        <Artwork item={item} choice={artwork} details={details} nestId={nest.id} entry={entry} />
      </div>
      <Audio
        src={src}
        preload="metadata"
        loop={loop}
        aria-label={item.name}
        onLoadedMetadata={(event) => {
          place.onLoadedMetadata(event.currentTarget);
          onDrawn();
        }}
        onTimeUpdate={(event) => place.onTimeUpdate(event.currentTarget)}
        onSuspend={drawnWhenHeldBack(onDrawn)}
        onError={onFailed}
        // Failing to play shows the file card instead.
        fallback={null}
      />
    </div>
  );
  const live = (
    <div aria-live="polite" className="sr-only">
      <span key={announcement.count}>{announcement.text}</span>
    </div>
  );

  const top = atTop(position);
  return (
    <div className="absolute inset-0 flex flex-col">
      {docked && top && controls}
      {artworkArea}
      {docked ? !top && controls : controls}
      {live}
    </div>
  );
}

/** Fall back to the icon and filename if the cover is missing or fails to render. */
function Artwork({
  item,
  choice,
  details,
  nestId,
  entry,
}: {
  item: ItemSummary;
  choice: NidoSettings["preview.audioArtwork"];
  details: { data?: AudioDetails; isPending: boolean };
  nestId: string;
  /** The trash entry a trashed file's cover comes from. */
  entry: string | undefined;
}) {
  const seen = useAddressSeen(item);
  const [coverFailed, setCoverFailed] = useState(false);
  if (choice === "nothing") return null;
  const iconAndName = (
    <>
      <ItemIcon kind={contentKind(item)} name={item.name} size={48} />
      <Caption title={item.name} />
    </>
  );
  if (choice === "icon-and-name") return iconAndName;
  // Nothing yet, so the icon doesn't flash before the cover.
  if (details.isPending) return null;
  const cover = details.data?.cover;
  if (!cover || coverFailed) return iconAndName;
  return (
    <>
      <img
        src={audioCoverUrl(nestId, item.path, { entry, seen })}
        alt="Cover art"
        onError={() => setCoverFailed(true)}
        className="nido-preview-file block max-h-[min(20rem,50cqh)] min-h-0 max-w-full object-contain"
      />
      <Caption title={details.data?.title ?? item.name} artist={details.data?.artist ?? null} />
    </>
  );
}

function Caption({ title, artist = null }: { title: string; artist?: string | null }) {
  return (
    <div className="max-w-md min-w-0 space-y-0.5">
      <p className="text-ui-base font-medium break-words">{title}</p>
      {artist && <p className="text-ui-sm text-muted-foreground break-words">{artist}</p>}
    </div>
  );
}

/** Show dim, flat bars until peaks arrive. */
function WaveformTrack({ peaks }: { peaks: readonly number[] | null }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const size = useAreaSize(box);
  let bars: ReactNode = null;
  if (size) {
    const count = Math.floor((size.width + BAR_GAP) / (BAR_WIDTH + BAR_GAP));
    const heights = peaks ? barHeights(peaks, count) : null;
    bars = (
      <svg
        width={size.width}
        height={size.height}
        viewBox={`0 0 ${size.width} ${size.height}`}
        className="absolute inset-0"
      >
        {Array.from({ length: count }, (_, bar) => {
          const height = Math.max(BAR_WIDTH, (heights?.[bar] ?? 0) * size.height);
          return (
            <rect
              key={bar}
              x={bar * (BAR_WIDTH + BAR_GAP)}
              y={(size.height - height) / 2}
              width={BAR_WIDTH}
              height={height}
              // Without `ry`, SVG uses `rx` for both axes and turns tall bars into ovals. Limit the
              // vertical radius to half the bar’s width.
              style={{ rx: "var(--shape-round)", ry: BAR_WIDTH / 2 }}
              fill="currentColor"
            />
          );
        })}
      </svg>
    );
  }
  return (
    <TimeSlider.Track
      data-waveform={peaks ? "ready" : "loading"}
      className={cn("relative h-full w-full", !peaks && "opacity-50")}
    >
      <div ref={setBox} aria-hidden className="text-muted-foreground absolute inset-0">
        {bars}
      </div>
      <div
        aria-hidden
        className="text-primary absolute inset-0"
        style={{ clipPath: "inset(0 calc(100% - var(--media-slider-fill, 0%)) 0 0)" }}
      >
        {bars}
      </div>
    </TimeSlider.Track>
  );
}
