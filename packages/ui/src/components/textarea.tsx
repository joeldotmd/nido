import * as React from "react";

import { cn } from "../cn";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "nido-motion-fast text-field placeholder:text-muted-foreground aria-invalid:border-destructive rounded-multiline disabled:bg-muted disabled:text-muted-foreground flex field-sizing-content min-h-(--multiline-min-height) w-full [resize:var(--multiline-resize)] border-(length:--control-border-width) border-(--field-edge) bg-(--field-fill) px-(--field-padding-x) py-(--multiline-padding-y) shadow-(--field-shadow) transition-[color,border-color,background-color] outline-none focus-visible:border-(--field-edge-active) disabled:cursor-not-allowed dark:bg-(--field-fill)",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
