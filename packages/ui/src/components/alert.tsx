import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "../cn";

const alertVariants = cva(
  "group/alert text-notice rounded-notice relative grid w-full items-start gap-(--notice-row-gap) border-(length:--notice-border-width) px-(--notice-padding-x) py-(--notice-padding-y) has-[>svg]:grid-cols-[var(--notice-icon-size)_1fr] has-[>svg]:gap-x-(--notice-icon-gap) [&>svg]:size-(--notice-icon-size) [&>svg]:translate-y-(--notice-icon-offset) [&>svg]:text-current",
  {
    variants: {
      variant: {
        default: "bg-card text-card-foreground",
        destructive: "bg-status-error text-status-error-foreground border-transparent",
        warning: "bg-status-warning text-status-warning-foreground border-transparent",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Alert({
  className,
  variant,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      data-variant={variant ?? "default"}
      role="alert"
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  );
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-title"
      className={cn(
        "line-clamp-1 min-h-(--notice-icon-size) font-medium tracking-tight group-has-[>svg]/alert:col-start-2",
        className,
      )}
      {...props}
    />
  );
}

function AlertDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "grid justify-items-start gap-(--notice-description-gap) group-has-[>svg]/alert:col-start-2 [&_p]:leading-relaxed",
        className,
      )}
      {...props}
    />
  );
}

export { Alert, AlertDescription, AlertTitle };
