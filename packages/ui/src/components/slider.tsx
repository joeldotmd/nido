"use client";

import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import * as React from "react";

import { cn } from "../cn";

/**
 * The slider marks each whole number from 0 to `max` with a dot. Set `max` to at least 1.
 * Name the slider with `aria-label` or `aria-labelledby`. Use `valueText` to supply the
 * label screen readers announce for each step.
 */
function Slider({
  "aria-label": label,
  "aria-labelledby": labelledBy,
  className,
  max,
  value,
  valueText,
  ...props
}: Omit<SliderPrimitive.Root.Props<number>, "className" | "min" | "step" | "value"> & {
  className?: string;
  max: number;
  value: number;
  valueText(value: number): string;
}) {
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
    >
      <SliderPrimitive.Control className="has-focus-visible:ring-ring rounded-round flex h-(--slider-height) w-full cursor-pointer touch-none items-center select-none has-focus-visible:ring-(length:--focus-ring-width) data-disabled:cursor-not-allowed data-disabled:opacity-50">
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
