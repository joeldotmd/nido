"use client";

import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import * as React from "react";

import { cn } from "../cn";

function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  // A real button, as before: it keeps `disabled`, and the label's `peer-disabled` look.
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      // One size for now; the style test reads it, as shadcn's switch has sizes.
      data-size="default"
      nativeButton
      render={<button type="button" />}
      className={cn(
        "peer group/switch nido-motion-fast data-checked:bg-primary data-checked:border-primary focus-visible:border-ring focus-visible:ring-ring rounded-switch inline-flex h-(--switch-height) w-(--switch-width) shrink-0 items-center border-(length:--switch-border-width) border-transparent shadow-(--switch-shadow) transition-all outline-none focus-visible:ring-(length:--focus-ring-width) disabled:cursor-not-allowed disabled:opacity-50 data-unchecked:bg-(--switch-fill)",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        // The thumb travels the track's inner width less its own.
        className="nido-motion-fast bg-background dark:data-unchecked:bg-foreground dark:data-checked:bg-primary-foreground rounded-switch pointer-events-none block h-(--switch-thumb-height) w-(--switch-thumb-width) shadow-(--switch-thumb-shadow) ring-0 transition-transform data-checked:translate-x-[calc(var(--switch-width)-var(--switch-border-width)*2-var(--switch-thumb-width))] data-unchecked:translate-x-0"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
