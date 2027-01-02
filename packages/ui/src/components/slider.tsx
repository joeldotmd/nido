"use client";

import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import * as React from "react";

import { cn } from "../cn";

/** How far a finger moves, in pixels, before it counts as a drag or a scroll. */
const TOUCH_SLOP = 6;

type SliderProps = SliderPrimitive.Root.Props<number>;
type Change = Parameters<NonNullable<SliderProps["onValueChange"]>>;
type Touch = {
  x: number;
  y: number;
  /** The value before the touch, which a scroll brings back. */
  before: number;
  /** Only a sideways touch drags. An upright one scrolls the page and never changes the value. */
  kind: "undecided" | "sideways" | "upright";
  /** The newest change the touch asked for. A tap makes it when the finger lifts. */
  last: Change | null;
};

/** Holds back a touch's changes until it's a sideways drag or a tap, so a swipe can scroll. */
function useTouchIntent({
  disabled,
  onValueChange,
  onValueCommitted,
  value: before,
}: Pick<SliderProps, "disabled" | "onValueChange" | "onValueCommitted"> & { value: number }) {
  const touch = React.useRef<Touch | null>(null);
  /** The touch behind a change. The keyboard and screen readers change the value without one. */
  const touchFor = (reason: Change[1]["reason"]) =>
    reason === "track-press" || reason === "drag" ? touch.current : null;
  const root: Pick<SliderProps, "onValueChange" | "onValueCommitted"> = {
    onValueChange(value, details) {
      const current = touchFor(details.reason);
      if (current) current.last = [value, details];
      if (current === null || current.kind === "sideways") onValueChange?.(value, details);
      else details.cancel();
    },
    onValueCommitted(value, details) {
      if (touchFor(details.reason)?.kind !== "upright") onValueCommitted?.(value, details);
    },
  };
  const control: React.ComponentProps<typeof SliderPrimitive.Control> = {
    onPointerDownCapture({ clientX: x, clientY: y, pointerType }) {
      touch.current =
        pointerType === "mouse" ? null : { x, y, before, kind: "undecided", last: null };
    },
    onPointerMove({ clientX, clientY }) {
      if (touch.current?.kind !== "undecided") return;
      const across = Math.abs(clientX - touch.current.x);
      const along = Math.abs(clientY - touch.current.y);
      if (Math.max(across, along) < TOUCH_SLOP) return;
      touch.current.kind = across > along ? "sideways" : "upright";
    },
    // The browser cancels the pointer when it starts to scroll, even after a sideways start.
    onPointerCancel() {
      const current = touch.current;
      if (current === null) return;
      const dragged = current.kind === "sideways" && current.last;
      current.kind = "upright";
      if (disabled || !dragged) return;
      onValueChange?.(current.before, dragged[1]);
      onValueCommitted?.(current.before, dragged[1]);
    },
    onPointerUp() {
      const current = touch.current;
      if (disabled || current?.kind !== "undecided" || current.last === null) return;
      onValueChange?.(...current.last);
      onValueCommitted?.(...current.last);
    },
  };
  return { root, control };
}

/**
 * The slider marks each whole number from 0 to `max` with a dot. Set `max` to at least 1.
 * Name the slider with `aria-label` or `aria-labelledby`. Use `valueText` to supply the
 * label screen readers announce for each step.
 */
function Slider({
  "aria-describedby": describedBy,
  "aria-label": label,
  "aria-labelledby": labelledBy,
  className,
  max,
  onValueChange,
  value,
  valueText,
  ...props
}: Omit<SliderProps, "className" | "min" | "step" | "value"> & {
  className?: string;
  max: number;
  value: number;
  valueText(value: number): string;
}) {
  const { root, control } = useTouchIntent({ ...props, onValueChange, value });
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      min={0}
      max={max}
      value={value}
      largeStep={1}
      thumbAlignment="edge"
      className={cn(
        "w-full [--slider-height:--spacing(8)] max-sm:[--slider-height:--spacing(10)]",
        className,
      )}
      {...props}
      {...root}
    >
      <SliderPrimitive.Control
        {...control}
        className="has-focus-visible:ring-ring rounded-round flex h-(--slider-height) w-full cursor-pointer touch-pan-y items-center select-none has-focus-visible:ring-(length:--focus-ring-width) data-disabled:cursor-not-allowed data-disabled:opacity-50"
      >
        <SliderPrimitive.Track className="bg-muted rounded-round relative size-full">
          <SliderPrimitive.Indicator className="bg-primary rounded-l-round" />
          {Array.from({ length: max + 1 }, (_, step) => (
            <span
              key={step}
              aria-hidden
              data-slot="slider-stop"
              className={cn(
                "rounded-round absolute top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2",
                step < value ? "bg-primary-foreground/75" : "bg-muted-foreground",
              )}
              // Inset the outer dots by the thumb radius so they line up with its center.
              style={{
                left: `calc(var(--slider-height) / 2 + (100% - var(--slider-height)) * ${step / max})`,
              }}
            />
          ))}
          {/* The thumb forms the end of the filled track. It's square in Sharp and round in the other styles. */}
          <SliderPrimitive.Thumb
            data-slot="slider-thumb"
            aria-describedby={describedBy}
            aria-label={label}
            aria-labelledby={labelledBy}
            getAriaValueText={(_, step) => valueText(step)}
            className="bg-primary rounded-round size-(--slider-height) p-[calc(var(--slider-height)/10)] outline-none"
          >
            <span className="bg-primary-foreground rounded-round block size-full shadow-(--switch-thumb-shadow)" />
          </SliderPrimitive.Thumb>
        </SliderPrimitive.Track>
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  );
}

export { Slider };
