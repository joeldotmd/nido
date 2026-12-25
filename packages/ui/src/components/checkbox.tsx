"use client";

import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import * as React from "react";

import { UiIcon } from "../icons/UiIcon";
import { cn } from "../cn";

function Checkbox({ className, ...props }: CheckboxPrimitive.Root.Props) {
  // A real button, as before: it keeps `disabled`, and the label's `peer-disabled` look.
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      nativeButton
      render={<button type="button" />}
      className={cn(
        "peer nido-motion-fast data-checked:bg-primary data-checked:text-primary-foreground data-checked:border-primary focus-visible:border-ring focus-visible:ring-ring aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive rounded-checkbox flex size-(--check-size) shrink-0 items-center justify-center border-(length:--control-border-width) border-(--field-edge) bg-(--check-fill) shadow-(--checkbox-shadow) transition-[color,box-shadow] outline-none focus-visible:ring-(length:--focus-ring-width) disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="pointer-events-none flex items-center justify-center text-current"
      >
        <UiIcon icon="ui.checkbox.checked" size={14} />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
