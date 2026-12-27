import * as React from "react";

import { cn } from "../cn";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "nido-motion-fast text-field file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground file:text-field rounded-field disabled:bg-muted disabled:text-muted-foreground file:text-control h-(--control-height) w-full min-w-0 border-(length:--control-border-width) border-(--field-edge) bg-(--field-fill) px-(--field-padding-x) py-(--field-padding-y) shadow-(--field-shadow) transition-[color,border-color,background-color] outline-none file:inline-flex file:h-(--field-file-height) file:border-0 file:bg-transparent file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed dark:bg-(--field-fill)",
        "aria-invalid:border-destructive focus-visible:border-(--field-edge-active)",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
