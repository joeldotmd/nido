import { createPlayer, useContainerAttach } from "@videojs/react";
import { Video, videoFeatures } from "@videojs/react/video";
import { VIDEO_CONTROLS_DEFAULT } from "@nido/core/setting-choices";
import { useEffect, useState, type SyntheticEvent } from "react";
import { useVideoCaptions } from "@/api/content-queries";
import { rawUrl } from "@/api/raw-url";
import {
  PortalContainerContext,
  UiIcon,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
} from "@nido/ui";
import { cn } from "@/lib/utils";
import { useSettings } from "@/settings/settings-context";
import { MEDIA_SHORTCUTS, mediaCommand } from "../keyboard-shortcuts";
import { useWorkspace } from "../workspace-context";
import { FileCard } from "./FileCard";
import { IconButton, ignore, runMediaKey, sharedParts } from "./media-controls";
import type { ControlContext, ControlPart } from "./PreviewControls";
import { usePreviewFrame } from "./PreviewFrame";
import { useMediaPlace } from "./use-media-place";
import { CenteredCard, fileVersion, heldBack, type Size, type ViewerProps } from "./viewer-common";
import { ZoomViewer, type MediaViewer } from "./ZoomViewer";
import { useEntryFor } from "../trash/trashed-place";

const { Player, usePlayer } = createPlayer({ features: videoFeatures });

/**
 * The size a video takes when the browser holds the file back before reading its own, and for a
 * file with no picture, so its controls still show.
 */
const STAND_IN_SIZE: Size = { width: 640, height: 360 };

/**
 * A video zooms and moves as an image does (`ZoomViewer`). It opens paused unless Autoplay videos
 * is on, which starts it muted. Loop video and audio decides whether it loops, until its Loop
 * control changes that. Shown again in its tab, it waits paused where it was left. A `.vtt` file
 * beside it gives it Captions. A file the browser can't play gets the file card, with Download.
 */
export function VideoViewer({ item, src, onDrawn }: ViewerProps) {
  const version = fileVersion(src, item);
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === version) {
    return (
      <CenteredCard>
        <FileCard item={item} message="Unable to play this video." />
      </CenteredCard>
    );
  }
  return (
    <Player key={version}>
      <PlayerArea
        item={item}
        src={src}
        onDrawn={onDrawn}
        onFailed={() => {
          setFailed(version);
          onDrawn();
        }}
      />
    </Player>
  );
}

function PlayerArea({
  item,
  src,
  onDrawn,
  onFailed,
}: ViewerProps & {
  onFailed(): void;
}) {
  const { snapshot } = useSettings();
  const values = snapshot?.values;
  const place = useMediaPlace(item);
  // Shown again, it waits paused where it was left.
  const autoplay = (values?.["preview.autoplayVideos"] ?? false) && !place.resumed;
  const loop = place.loopChoice ?? values?.["preview.loop"] ?? false;
  const { nest } = useWorkspace();
  const entry = useEntryFor()(item.path);
  const captionsPath = useVideoCaptions(nest.id, item.path, { entry }).data?.path ?? null;
  const [size, setSize] = useState<Size | null>(null);
  // Full screen shows Preview's frame, so its background, its focus and its keys come along.
  const frame = usePreviewFrame();
  const attachContainer = useContainerAttach();
  useEffect(() => {
    attachContainer?.(frame);
    return () => attachContainer?.(null);
  }, [attachContainer, frame]);

  const store = usePlayer();
  const playing = usePlayer((state) => !state.paused);
  const fullScreen = usePlayer((state) => state.isFullscreen);
  const canFullScreen = usePlayer((state) => state.fullscreenAvailability === "available");
  const canPictureInPicture = usePlayer(
    (state) => state.pictureInPictureAvailability === "available",
  );
  const canChangeSpeed = usePlayer((state) => state.playbackRateAvailability === "available");
  const hasCaptions = usePlayer((state) =>
    state.textTrackList.some((track) => track.kind === "captions" || track.kind === "subtitles"),
  );

  function onLoadedMetadata(event: SyntheticEvent<HTMLVideoElement>) {
    place.onLoadedMetadata(event.currentTarget);
    const { videoWidth: width, videoHeight: height } = event.currentTarget;
    setSize(width > 0 && height > 0 ? { width, height } : STAND_IN_SIZE);
    onDrawn();
  }

  function onSuspend(event: SyntheticEvent<HTMLVideoElement>) {
    if (!heldBack(event.currentTarget)) return;
    setSize((current) => current ?? STAND_IN_SIZE);
    onDrawn();
  }

  const media: MediaViewer = {
    playing,
    onKey(event, announce) {
      const command = mediaCommand(event);
      if (!command) return false;
      switch (command) {
        case "media.captions":
          if (!hasCaptions) return false;
          announce(store.toggleSubtitles() ? "Captions on" : "Captions off");
          return true;
        case "media.fullScreen":
          // Without full screen, F fits the video, as for an image.
          if (!canFullScreen) return false;
          void (store.state.isFullscreen ? store.exitFullscreen() : store.requestFullscreen());
          return true;
        default:
          return runMediaKey(command, store, announce);
      }
    },
    parts(context) {
      const { compact } = context;
      const shown: readonly string[] = values?.["preview.controls"].video ?? VIDEO_CONTROLS_DEFAULT;
      const inBar = (id: string) => !compact && shown.includes(id);
      const shared = sharedParts(context, { inBar, loop, onLoop: place.setLoop });
      const lead: ControlPart[] = [shared.play, shared.timeline, shared.time, shared.volume];
      if (hasCaptions) {
        lead.push({
          id: "captions",
          inBar: inBar("captions"),
          bar: <CaptionsButton context={context} />,
          menu: <CaptionsItem />,
        });
      }
      const trail: ControlPart[] = [];
      if (canChangeSpeed) trail.push(shared.speed);
      if (canPictureInPicture) {
        trail.push({
          id: "pip",
          inBar: inBar("pip"),
          bar: <PictureInPictureButton context={context} />,
          menu: <PictureInPictureItem />,
        });
      }
      trail.push(shared.loop);
      if (canFullScreen) {
        trail.push({ id: "full-screen", inBar: true, bar: <FullScreenButton context={context} /> });
      }
      return { lead, trail };
    },
  };

  return (
    // Full screen shows only the frame, so menus and tooltips open inside it then.
    <PortalContainerContext value={fullScreen ? frame : null}>
      <ZoomViewer
        item={item}
        kind="video"
        file={size}
        media={media}
        renderFile={(placement) => (
          <Video
            src={src}
            preload="metadata"
            playsInline
            autoPlay={autoplay}
            muted={autoplay}
            loop={loop}
            aria-label={item.name}
            onLoadedMetadata={onLoadedMetadata}
            onTimeUpdate={(event) => place.onTimeUpdate(event.currentTarget)}
            onSuspend={onSuspend}
            onError={onFailed}
            className={cn(
              "nido-preview-file",
              placement?.className ?? "block max-h-full max-w-full",
            )}
            style={placement?.style}
            // Failing to play shows the file card instead.
            fallback={null}
          >
            {captionsPath !== null && (
              <track
                kind="captions"
                src={rawUrl(nest.id, captionsPath, { entry })}
                label="Captions"
              />
            )}
          </Video>
        )}
      />
    </PortalContainerContext>
  );
}

type PartProps = { context: ControlContext };

function CaptionsButton({ context }: PartProps) {
  const showing = usePlayer((state) => state.subtitlesShowing);
  const store = usePlayer();
  return (
    <IconButton
      context={context}
      label="Captions"
      shortcut={MEDIA_SHORTCUTS["media.captions"].hint}
      pressed={showing}
      onClick={() => store.toggleSubtitles()}
    >
      <UiIcon icon="ui.media.captions" size={16} />
    </IconButton>
  );
}

function CaptionsItem() {
  const showing = usePlayer((state) => state.subtitlesShowing);
  const store = usePlayer();
  return (
    <DropdownMenuCheckboxItem
      checked={showing}
      onCheckedChange={(checked) => store.toggleSubtitles(checked)}
    >
      Captions
    </DropdownMenuCheckboxItem>
  );
}

function usePictureInPicture() {
  const active = usePlayer((state) => state.isPictureInPicture);
  const store = usePlayer();
  return {
    label: active ? "Exit picture in picture" : "Picture in picture",
    toggle: () =>
      (active ? store.exitPictureInPicture() : store.requestPictureInPicture()).catch(ignore),
  };
}

function PictureInPictureButton({ context }: PartProps) {
  const { label, toggle } = usePictureInPicture();
  return (
    <IconButton context={context} label={label} onClick={toggle}>
      <UiIcon icon="ui.media.picture-in-picture" size={16} />
    </IconButton>
  );
}

function PictureInPictureItem() {
  const { label, toggle } = usePictureInPicture();
  return <DropdownMenuItem onSelect={toggle}>{label}</DropdownMenuItem>;
}

function FullScreenButton({ context }: PartProps) {
  const fullScreen = usePlayer((state) => state.isFullscreen);
  const store = usePlayer();
  return (
    <IconButton
      context={context}
      label={fullScreen ? "Exit full screen" : "Full screen"}
      shortcut={MEDIA_SHORTCUTS["media.fullScreen"].hint}
      onClick={() => void (fullScreen ? store.exitFullscreen() : store.requestFullscreen())}
    >
      <UiIcon icon={fullScreen ? "ui.media.exit-full-screen" : "ui.media.full-screen"} size={16} />
    </IconButton>
  );
}
