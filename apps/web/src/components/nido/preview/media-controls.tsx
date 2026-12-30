import { createPlayer, TimeSlider, VolumeSlider } from "@videojs/react";
import { audioFeatures } from "@videojs/react/audio";
import type { ReactNode } from "react";
import {
  Button,
  UiIcon,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@nido/ui";
import { cn } from "@/lib/utils";
import { InfoTooltip } from "../InfoTooltip";
import { MEDIA_SHORTCUTS, type MediaCommand } from "../keyboard-shortcuts";
import { clockTime, seekTarget, timeReadout } from "./media-time";
import { MENU_SURFACE, type ControlContext, type ControlPart } from "./PreviewControls";

/**
 * The audio player, and the hook both players' controls read it with: every Video.js player gives
 * the same context, and a video's state has all of audio's.
 */
export const { Player: AudioPlayer, usePlayer: useMediaPlayer } = createPlayer({
  features: audioFeatures,
});

/** The player's store, for its actions. */
export const useMediaStore = () => useMediaPlayer();
type MediaStore = ReturnType<typeof useMediaStore>;

/** The speeds Playback speed offers. */
export const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
/** How far ← and → skip, in seconds. */
const SKIP_SECONDS = 10;
/** The volume Unmute brings back when Volume is at 0. */
const UNMUTE_VOLUME = 0.25;

const speedLabel = (rate: number) => `${rate}×`;
export const ignore = () => undefined;

type Sound = { muted: boolean; volume: number };
type SoundStore = {
  state: Sound;
  setMuted(muted: boolean): boolean;
  setVolume(volume: number): number;
};

/** Muted, or with Volume at 0: either way the file makes no sound and offers Unmute. */
const isSilent = (state: Sound) => state.muted || state.volume === 0;

/**
 * Mutes, or unmutes a silent file. Volume at 0 alone isn't muted, so unmuting then also sets a
 * volume above 0. Returns whether the file is silent now.
 */
function toggleSound(store: SoundStore): boolean {
  if (!isSilent(store.state)) return store.setMuted(true);
  store.setMuted(false);
  if (store.state.volume === 0) store.setVolume(UNMUTE_VOLUME);
  return isSilent(store.state);
}

/**
 * Runs the keys video and audio share (play and pause, skip, mute and the number keys) and says
 * what changed through `announce`. False for any other command, such as Captions.
 */
export function runMediaKey(
  command: MediaCommand | { jumpTo: number },
  store: MediaStore,
  announce: (text: string) => void,
): boolean {
  const { state } = store;
  const seekTo = (time: number) => {
    const target = seekTarget(time, state.duration);
    if (target === null) return;
    store.seek(target).catch(ignore);
    announce(timeReadout(target, state.duration).spoken);
  };
  if (typeof command === "object") {
    // 0 is the start even when the length isn't known.
    seekTo(command.jumpTo === 0 ? 0 : command.jumpTo * state.duration);
    return true;
  }
  switch (command) {
    case "media.playPause":
      if (state.paused) {
        store.play().catch(ignore);
        announce("Playing");
      } else {
        store.pause();
        announce("Paused");
      }
      return true;
    case "media.back":
      seekTo(state.currentTime - SKIP_SECONDS);
      return true;
    case "media.forward":
      seekTo(state.currentTime + SKIP_SECONDS);
      return true;
    case "media.mute":
      announce(toggleSound(store) ? "Muted" : "Unmuted");
      return true;
    default:
      return false;
  }
}

/**
 * The controls video and audio share, by ID, for a viewer to lay out. `inBar` says which stay in
 * the bar; Play and pause and the Timeline always do. `waveform`, when given, is the Timeline's
 * track.
 */
export function sharedParts(
  context: ControlContext,
  {
    inBar,
    loop,
    onLoop,
    waveform = null,
    timelineClassName,
  }: {
    inBar(id: string): boolean;
    loop: boolean;
    onLoop(loop: boolean): void;
    waveform?: ReactNode;
    timelineClassName?: string;
  },
) {
  return {
    play: { id: "play", inBar: true, bar: <PlayButton context={context} /> },
    timeline: {
      id: "timeline",
      inBar: true,
      bar: <Timeline context={context} waveform={waveform} className={timelineClassName} />,
    },
    time: {
      id: "time",
      inBar: inBar("time"),
      bar: <TimeShown />,
      menu: (
        <DropdownMenuLabel className="text-muted-foreground font-normal">
          <TimeShown />
        </DropdownMenuLabel>
      ),
    },
    volume: {
      id: "volume",
      inBar: inBar("volume"),
      bar: <VolumeControls context={context} />,
      menu: <MuteItem />,
    },
    speed: {
      id: "speed",
      inBar: inBar("speed"),
      bar: <SpeedMenu context={context} />,
      menu: (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Playback speed</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className={MENU_SURFACE}>
            <SpeedChoices />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ),
    },
    loop: {
      id: "loop",
      inBar: inBar("loop"),
      bar: <LoopButton context={context} loop={loop} onLoop={onLoop} />,
      menu: (
        <DropdownMenuCheckboxItem checked={loop} onCheckedChange={onLoop}>
          Loop
        </DropdownMenuCheckboxItem>
      ),
    },
  } satisfies Record<string, ControlPart>;
}

type PartProps = { context: ControlContext };

export function IconButton({
  context,
  label,
  shortcut,
  pressed,
  onClick,
  children,
}: PartProps & {
  label: string;
  shortcut?: string;
  pressed?: boolean;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <InfoTooltip label={label} shortcut={shortcut} side={context.side}>
      <Button
        variant="ghost"
        size="icon-control"
        aria-label={label}
        aria-pressed={pressed}
        onClick={onClick}
        className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
      >
        {children}
      </Button>
    </InfoTooltip>
  );
}

function PlayButton({ context }: PartProps) {
  const store = useMediaPlayer();
  const paused = useMediaPlayer((state) => state.paused);
  return (
    <IconButton
      context={context}
      label={paused ? "Play" : "Pause"}
      shortcut={MEDIA_SHORTCUTS["media.playPause"].hint}
      onClick={() => (paused ? store.play().catch(ignore) : store.pause())}
    >
      <UiIcon icon={paused ? "ui.media.play" : "ui.media.pause"} size={16} />
    </IconButton>
  );
}

/** Where playback is, of how long the file is: "1:05 / 3:00". */
function TimeShown() {
  const current = useMediaPlayer((state) => state.currentTime);
  const duration = useMediaPlayer((state) => state.duration);
  const { text, spoken } = timeReadout(current, duration);
  return (
    <span className="px-(--viewer-text-padding-x) text-sm whitespace-nowrap tabular-nums">
      <span aria-hidden>{text}</span>
      <span className="sr-only">{spoken}</span>
    </span>
  );
}

/**
 * Drag or click to seek. Screen readers hear its value as Time reads it. Over video it takes the
 * room the other controls leave. A `waveform` takes the thin track's place, as tall as the
 * controls.
 */
function Timeline({
  context,
  waveform,
  className,
}: PartProps & { waveform: ReactNode; className?: string }) {
  const current = useMediaPlayer((state) => state.currentTime);
  const duration = useMediaPlayer((state) => state.duration);
  return (
    <TimeSlider.Root
      label="Timeline"
      className={cn(
        "group/timeline relative mx-(--slider-margin-x) flex h-(--control-size) w-48 min-w-16 shrink cursor-pointer touch-none items-center outline-none",
        context.layout === "over-video" && "flex-1",
        className,
      )}
    >
      {waveform ?? (
        <TimeSlider.Track className="bg-muted-foreground/30 rounded-round relative h-(--slider-track-height) w-full">
          <TimeSlider.Buffer className="bg-muted-foreground/40 rounded-round absolute inset-y-0 left-0 w-(--media-slider-buffer)" />
          <TimeSlider.Fill className="bg-foreground rounded-round absolute inset-y-0 left-0 w-(--media-slider-fill)" />
        </TimeSlider.Track>
      )}
      <TimeSlider.Thumb
        aria-valuetext={timeReadout(current, duration).spoken}
        className="bg-foreground focus-visible:ring-ring rounded-round absolute left-(--media-slider-fill) size-(--slider-thumb-size) -translate-x-1/2 outline-none focus-visible:ring-(length:--focus-ring-width)"
      />
      <TimeSlider.Preview
        className={cn(
          "bg-foreground text-background rounded-chip pointer-events-none px-(--slider-tip-padding-x) py-(--slider-tip-padding-y) text-xs tabular-nums opacity-0 data-pointing:opacity-100",
          context.side === "top"
            ? "bottom-full mb-(--slider-tip-offset)"
            : "top-full mt-(--slider-tip-offset)",
        )}
        render={(props, state) => (
          <div {...props} aria-hidden>
            {clockTime((state.pointerPercent / 100) * duration)}
          </div>
        )}
      />
    </TimeSlider.Root>
  );
}

function VolumeControls({ context }: PartProps) {
  const muted = useMediaPlayer(isSilent);
  const canSetVolume = useMediaPlayer((state) => state.volumeAvailability === "available");
  const store = useMediaPlayer();
  const label = muted ? "Unmute" : "Mute";
  return (
    <>
      <IconButton
        context={context}
        label={label}
        shortcut={MEDIA_SHORTCUTS["media.mute"].hint}
        onClick={() => toggleSound(store)}
      >
        <UiIcon icon={muted ? "ui.media.mute" : "ui.media.unmute"} size={16} />
      </IconButton>
      {canSetVolume && <VolumeBar />}
    </>
  );
}

function VolumeBar() {
  const valueText = useMediaPlayer((state) =>
    isSilent(state) ? "Muted" : `${Math.round(state.volume * 100)}%`,
  );
  return (
    <VolumeSlider.Root
      label="Volume"
      className="relative mx-(--slider-margin-x) flex h-(--control-size) w-20 shrink-0 cursor-pointer touch-none items-center outline-none"
    >
      <VolumeSlider.Track className="bg-muted-foreground/30 rounded-round relative h-(--slider-track-height) w-full">
        <VolumeSlider.Fill className="bg-foreground rounded-round absolute inset-y-0 left-0 w-(--media-slider-fill)" />
      </VolumeSlider.Track>
      <VolumeSlider.Thumb
        aria-valuetext={valueText}
        className="bg-foreground focus-visible:ring-ring rounded-round absolute left-(--media-slider-fill) size-(--slider-thumb-size) -translate-x-1/2 outline-none focus-visible:ring-(length:--focus-ring-width)"
      />
    </VolumeSlider.Root>
  );
}

function MuteItem() {
  const muted = useMediaPlayer(isSilent);
  const store = useMediaPlayer();
  return (
    <DropdownMenuItem onSelect={() => toggleSound(store)}>
      {muted ? "Unmute" : "Mute"}
    </DropdownMenuItem>
  );
}

function SpeedChoices() {
  const rate = useMediaPlayer((state) => state.playbackRate);
  const store = useMediaPlayer();
  return (
    <DropdownMenuRadioGroup
      value={String(rate)}
      onValueChange={(value) => store.setPlaybackRate(Number(value))}
    >
      {PLAYBACK_SPEEDS.map((speed) => (
        <DropdownMenuRadioItem key={speed} value={String(speed)}>
          {speedLabel(speed)}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

function SpeedMenu({ context }: PartProps) {
  const rate = useMediaPlayer((state) => state.playbackRate);
  return (
    <DropdownMenu modal={false} onOpenChange={(open) => context.hold("menu", open)}>
      <InfoTooltip label="Playback speed" side={context.side}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label="Playback speed" className="tabular-nums">
            <UiIcon icon="ui.media.playback-speed" size={16} />
            {speedLabel(rate)}
          </Button>
        </DropdownMenuTrigger>
      </InfoTooltip>
      <DropdownMenuContent
        aria-label="Playback speed"
        side={context.side}
        align="center"
        className={MENU_SURFACE}
      >
        <SpeedChoices />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LoopButton({
  context,
  loop,
  onLoop,
}: PartProps & {
  loop: boolean;
  onLoop(loop: boolean): void;
}) {
  return (
    <IconButton context={context} label="Loop" pressed={loop} onClick={() => onLoop(!loop)}>
      <UiIcon icon="ui.media.loop" size={16} />
    </IconButton>
  );
}
