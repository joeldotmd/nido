import type { NidoSettings } from "@nido/core/settings-contract";
import {
  Fragment,
  useLayoutEffect,
  useState,
  type CSSProperties,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  Button,
  UiIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@nido/ui";
import { cn } from "@/lib/utils";
import { InfoTooltip } from "../InfoTooltip";
import { VIEWER_SHORTCUTS } from "../keyboard-shortcuts";
import { useToastClearance } from "../use-toast-clearance";
import type { IdleHold } from "./use-idle-controls";
import { ZOOM_PRESETS, ZoomField, type ZoomPreset } from "./ZoomField";
import type { FitMode } from "./zoom-math";

export type ControlsPosition = NidoSettings["preview.controlsPosition"];

/** The file's dimensions and size: shown, and as screen readers read it. */
export type Readout = { text: string; spoken: string };

/** Where floating controls sit, 16px in from the area's edges. */
const FLOATING_POSITION_CLASSES: Record<ControlsPosition, string> = {
  "bottom-right": "bottom-4 right-4",
  "bottom-center": "bottom-4 left-1/2 -translate-x-1/2",
  "bottom-left": "bottom-4 left-4",
  "top-right": "top-4 right-4",
  "top-center": "top-4 left-1/2 -translate-x-1/2",
  "top-left": "top-4 left-4",
};

/** Where docked controls sit in their bar. */
const DOCKED_JUSTIFY_CLASSES: Record<ControlsPosition, string> = {
  "bottom-right": "justify-end",
  "bottom-center": "justify-center",
  "bottom-left": "justify-start",
  "top-right": "justify-end",
  "top-center": "justify-center",
  "top-left": "justify-start",
};

export const atTop = (position: ControlsPosition) => position.startsWith("top");

/** The space between the controls and toasts stacked beside them. */
const TOAST_GAP = 8;

/**
 * Tells `onCrowded` how many pixels `toolbar` lacks. It checks again when the toolbar or a part
 * changes size, such as a Time that reaches an hour.
 */
function useCrowding(
  toolbar: HTMLElement | null,
  onCrowded: ((lacking: number) => void) | undefined,
) {
  // After each render, since the parts in the bar can change with it.
  useLayoutEffect(() => {
    if (!toolbar || !onCrowded) return;
    const check = () => {
      const lacking = toolbar.scrollWidth - toolbar.clientWidth;
      if (lacking > 0) onCrowded(lacking);
    };
    check();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(check);
    observer.observe(toolbar);
    for (const part of toolbar.children) observer.observe(part);
    return () => observer.disconnect();
  });
}

/** How Preview controls show: over the file, in a bar of their own, or along a video's edge. */
export type ControlsLayout = NidoSettings["preview.controlsLayout"];

/** What the controls are laid out with, for the parts a viewer adds. */
export type ControlContext = {
  layout: ControlsLayout;
  /** A narrow area: only the essentials stay in the bar. */
  compact: boolean;
  /** Which side of the controls tooltips and menus open on. */
  side: "top" | "bottom";
  hold(reason: IdleHold, on: boolean): void;
};

/**
 * One control: `bar` in the toolbar, or, when it isn't `inBar`, `menu` in More controls, as menu
 * items, in toolbar order.
 */
export type ControlPart = { id: string; inBar: boolean; bar: ReactNode; menu?: ReactNode };

/** The zoom controls, which a viewer can move into More controls. */
export type ZoomControl = "zoom-out" | "zoom-level" | "zoom-in";

/** The surface menus from the controls open on. */
export const MENU_SURFACE =
  "nido-floating-surface border-(--surface-floating-border) bg-(--surface-floating-bg)";

/**
 * The zoom controls, with a viewer's own controls `before` and `after` them, then the file's
 * dimensions and size (`readout`) when `showReadout` and the bar isn't `compact`. A video adds its
 * parts around all of them (`media`) and picks which zoom controls stay in the bar (`zoomInBar`).
 * Hidden ones go in More controls, at the end, with `moreItems`. While `shown` is false, floating
 * controls fade out without taking focus away.
 */
export function PreviewControls({
  position,
  layout,
  shown,
  compact,
  scale,
  presets,
  atMin,
  atMax,
  before = null,
  after = null,
  readout = null,
  showReadout = false,
  moreItems = null,
  zoomInBar = () => true,
  media = null,
  overVideo = null,
  onStep,
  onZoom,
  onFit,
  hold,
  onCrowded,
}: {
  position: ControlsPosition;
  layout: ControlsLayout;
  shown: boolean;
  compact: boolean;
  scale: number;
  presets?: readonly ZoomPreset[];
  atMin: boolean;
  atMax: boolean;
  before?: ReactNode;
  after?: ReactNode;
  readout?: Readout | null;
  showReadout?: boolean;
  moreItems?: ReactNode;
  zoomInBar?(control: ZoomControl): boolean;
  media?: { lead: ControlPart[]; trail: ControlPart[] } | null;
  overVideo?: CSSProperties | null;
  onStep(direction: 1 | -1): void;
  onZoom(scale: number): void;
  onFit(mode: FitMode): void;
  hold(reason: IdleHold, on: boolean): void;
  /** Called with how many pixels the bar lacks when its parts don't fit, unless it's compact. */
  onCrowded?(lacking: number): void;
}) {
  const top = atTop(position);
  const tooltipSide = top ? "bottom" : "top";

  // A zoom from More controls keeps the menu open, so it can zoom again.
  const stepFromMenu = (direction: 1 | -1) => (event: Event) => {
    event.preventDefault();
    onStep(direction);
  };

  const zoomParts: ControlPart[] = [
    {
      id: "zoom-out",
      inBar: zoomInBar("zoom-out"),
      bar: (
        <InfoTooltip
          label="Zoom out"
          shortcut={VIEWER_SHORTCUTS["preview.zoomOut"].hint}
          side={tooltipSide}
          wrapTrigger
        >
          <Button
            variant="ghost"
            size="icon-control"
            aria-label="Zoom out"
            disabled={atMin}
            onClick={() => onStep(-1)}
          >
            <UiIcon icon="ui.zoom.out" size={16} />
          </Button>
        </InfoTooltip>
      ),
      menu: (
        <DropdownMenuItem disabled={atMin} onSelect={stepFromMenu(-1)}>
          Zoom out
        </DropdownMenuItem>
      ),
    },
    {
      id: "zoom-level",
      inBar: zoomInBar("zoom-level"),
      bar: (
        <ZoomField
          scale={scale}
          presets={presets}
          listAbove={!top}
          onZoom={onZoom}
          onFit={onFit}
          onOpenChange={(open) => hold("menu", open)}
        />
      ),
      menu: (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Zoom level</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className={MENU_SURFACE}>
            {(presets ?? ZOOM_PRESETS).map((preset) => (
              <DropdownMenuItem
                key={preset.label}
                onSelect={() =>
                  "fit" in preset ? onFit(preset.fit) : onZoom(preset.percent / 100)
                }
              >
                {preset.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      ),
    },
    {
      id: "zoom-in",
      inBar: zoomInBar("zoom-in"),
      bar: (
        <InfoTooltip
          label="Zoom in"
          shortcut={VIEWER_SHORTCUTS["preview.zoomIn"].hint}
          side={tooltipSide}
          wrapTrigger
        >
          <Button
            variant="ghost"
            size="icon-control"
            aria-label="Zoom in"
            disabled={atMax}
            onClick={() => onStep(1)}
          >
            <UiIcon icon="ui.zoom.in" size={16} />
          </Button>
        </InfoTooltip>
      ),
      menu: (
        <DropdownMenuItem disabled={atMax} onSelect={stepFromMenu(1)}>
          Zoom in
        </DropdownMenuItem>
      ),
    },
  ];
  const sizePart: ControlPart[] = readout
    ? [
        {
          id: "size",
          inBar: showReadout && !compact,
          bar: (
            <span className="text-muted-foreground px-(--viewer-text-padding-x) text-sm whitespace-nowrap tabular-nums">
              <span aria-hidden>{readout.text}</span>
              <span className="sr-only">{readout.spoken}</span>
            </span>
          ),
          menu: (
            <DropdownMenuLabel className="text-muted-foreground font-normal tabular-nums">
              <span aria-hidden>{readout.text}</span>
              <span className="sr-only">{readout.spoken}</span>
            </DropdownMenuLabel>
          ),
        },
      ]
    : [];
  // A viewer's own controls, around the zoom controls and before the size.
  const own = (id: string, node: ReactNode): ControlPart[] =>
    node ? [{ id, inBar: true, bar: node }] : [];
  const parts = [
    ...(media?.lead ?? []),
    ...own("before", before),
    ...zoomParts,
    ...own("after", after),
    ...sizePart,
    ...(media?.trail ?? []),
  ];
  return (
    <ControlsBar
      position={position}
      layout={layout}
      shown={shown}
      parts={parts}
      moreItems={moreItems}
      overVideo={overVideo}
      hold={hold}
      onCrowded={compact ? undefined : onCrowded}
    />
  );
}

/**
 * The toolbar around a viewer's `parts`: those `inBar` in the bar, in order, and the rest, with
 * `moreItems`, in More controls at the end. Floating, it fades out while `shown` is false without
 * taking focus away. Over video, it sits along the video's edge at `overVideo`.
 */
export function ControlsBar({
  position,
  layout,
  shown,
  parts,
  moreItems = null,
  overVideo = null,
  hold,
  onCrowded,
}: {
  position: ControlsPosition;
  layout: ControlsLayout;
  shown: boolean;
  parts: ControlPart[];
  moreItems?: ReactNode;
  overVideo?: CSSProperties | null;
  hold(reason: IdleHold, on: boolean): void;
  /** Called with how many pixels the bar lacks when its parts don't fit. */
  onCrowded?(lacking: number): void;
}) {
  const [toolbar, setToolbar] = useState<HTMLElement | null>(null);
  useToastClearance(toolbar, { top: atTop(position), gap: TOAST_GAP });
  useCrowding(toolbar, onCrowded);
  const top = atTop(position);
  const docked = layout === "docked";
  const alongVideo = layout === "over-video" && overVideo !== null;
  const tooltipSide = top ? "bottom" : "top";

  const hover = (on: boolean) => (event: PointerEvent) => {
    if (event.pointerType === "mouse") hold("hover", on);
  };
  const onBlur = (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) hold("focus", false);
  };
  const inMenu = parts.filter((part) => !part.inBar && part.menu);

  const bar = (
    <div
      ref={setToolbar}
      role="toolbar"
      aria-label="Preview controls"
      data-preview-controls
      data-shown={shown}
      onPointerEnter={hover(true)}
      onPointerLeave={hover(false)}
      onFocus={() => hold("focus", true)}
      onBlur={onBlur}
      style={alongVideo ? overVideo : undefined}
      className={cn(
        "flex items-center gap-(--viewer-bar-gap) p-(--viewer-bar-padding)",
        !docked && [
          "nido-floating-surface nido-motion-standard absolute z-10 transition-opacity",
          alongVideo
            ? "min-w-0"
            : ["rounded-surface max-w-[calc(100%-2rem)]", FLOATING_POSITION_CLASSES[position]],
          !shown && "pointer-events-none opacity-0",
        ],
      )}
    >
      {parts.map((part) => part.inBar && <Fragment key={part.id}>{part.bar}</Fragment>)}
      {(inMenu.length > 0 || moreItems) && (
        <DropdownMenu modal={false} onOpenChange={(open) => hold("menu", open)}>
          <InfoTooltip label="More controls" side={tooltipSide}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-control" aria-label="More controls">
                <UiIcon icon="ui.viewer.more" size={16} />
              </Button>
            </DropdownMenuTrigger>
          </InfoTooltip>
          <DropdownMenuContent
            aria-label="More controls"
            side={tooltipSide}
            align="end"
            // An item that moved focus elsewhere, such as into a search field, keeps it there.
            onCloseAutoFocus={(event) => {
              const focused = document.activeElement;
              if (focused && focused !== document.body) event.preventDefault();
            }}
            className={MENU_SURFACE}
          >
            {inMenu.map((part) => (
              <Fragment key={part.id}>{part.menu}</Fragment>
            ))}
            {moreItems}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );

  if (!docked) return bar;
  return (
    <div
      className={cn(
        "bg-background flex shrink-0 px-(--viewer-dock-padding-x) py-(--viewer-dock-padding-y)",
        top ? "border-b" : "border-t",
        DOCKED_JUSTIFY_CLASSES[position],
      )}
    >
      {bar}
    </div>
  );
}
