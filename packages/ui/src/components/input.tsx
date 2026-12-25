import * as React from "react";

import { cn } from "../cn";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "nido-motion-fast text-field file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground file:text-field rounded-field disabled:bg-muted disabled:text-muted-foreground file:text-control h-(--control-height) w-full min-w-0 border-(length:--control-border-width) border-(--field-edge) bg-(--field-fill) px-(--field-padding-x) py-(--field-padding-y) shadow-(--field-shadow) transition-[color,box-shadow,background-color] outline-none file:inline-flex file:h-(--field-file-height) file:border-0 file:bg-transparent file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed dark:bg-(--field-fill)",
        "focus-visible:border-ring focus-visible:ring-ring focus-visible:ring-(length:--focus-ring-width)",
        "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
