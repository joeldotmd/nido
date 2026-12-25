import * as React from "react";

import { cn } from "../cn";
import { Slot } from "./slot";

function Skeleton({
  className,
  asChild = false,
  children,
  ...props
}: React.ComponentProps<"div"> & { asChild?: boolean }) {
  const classes = cn("bg-muted-foreground/15 animate-pulse rounded-placeholder", className);
  if (asChild && React.isValidElement(children)) {
    return (
      <Slot data-slot="skeleton" className={classes} {...props}>
        {children}
      </Slot>
    );
  }
  return (
    <div data-slot="skeleton" className={classes} {...props}>
      {children}
    </div>
  );
}

export { Skeleton };
