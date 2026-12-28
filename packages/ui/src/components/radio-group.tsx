"use client";

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import * as React from "react";

import { cn } from "../cn";

function RadioGroup({ className, ...props }: RadioGroupPrimitive.Props) {
  return (
    <RadioGroupPrimitive
      data-slot="radio-group"
      className={cn("grid gap-(--radio-group-gap)", className)}
      {...props}
    />
  );
}

function RadioGroupItem({ className, ...props }: RadioPrimitive.Root.Props) {
  // A real button, as before: it keeps `disabled`, and the label's `peer-disabled` look.
  return (
    <RadioPrimitive.Root
      data-slot="radio-group-item"
      nativeButton
      render={<button type="button" />}
      className={cn(
        "nido-motion-fast data-checked:bg-primary data-checked:border-primary focus-visible:border-ring focus-visible:ring-ring aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive rounded-radio aspect-square size-(--check-size) shrink-0 border-(length:--control-border-width) border-(--check-edge) bg-(--check-fill) transition-[color,box-shadow] outline-none focus-visible:ring-(length:--focus-ring-width) disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <RadioPrimitive.Indicator
        data-slot="radio-group-indicator"
        // Size the indicator to fit inside the border. Using the full button size shifts the dot
        // down and to the right.
        className="relative flex size-full items-center justify-center"
      >
        {/* A plain dot, so the control doesn't depend on an icon library. */}
        <span className="bg-primary-foreground rounded-radio absolute top-1/2 left-1/2 size-(--radio-dot-size) -translate-x-1/2 -translate-y-1/2" />
      </RadioPrimitive.Indicator>
    </RadioPrimitive.Root>
  );
}

export { RadioGroup, RadioGroupItem };
