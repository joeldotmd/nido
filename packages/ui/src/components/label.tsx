import * as React from "react";

import { cn } from "../cn";

// Base UI has no label part; a native label names its control the same way.
function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    <label
      data-slot="label"
      className={cn(
        "text-label flex items-center gap-(--label-gap) leading-none font-(--label-weight) select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { Label };
