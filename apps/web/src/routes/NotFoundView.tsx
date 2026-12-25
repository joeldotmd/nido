import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * "Not found", for an address that names nothing or an item that is gone (`DeletedItemView`).
 * `fullPage` fills the window, for addresses outside a Nest.
 */
export function NotFoundView({
  fullPage = false,
  actions,
  children,
}: {
  fullPage?: boolean;
  /** Buttons under the explanation. */
  actions?: ReactNode;
  /** Replaces the default explanation. */
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "bg-canvas text-foreground grid place-items-center px-6 py-10",
        fullPage ? "min-h-app" : "h-full",
      )}
    >
      <div className="flex max-w-md flex-col items-center text-center">
        <h1 className="nido-page-title">Not found</h1>
        <p className="text-ui-base text-muted-foreground mt-3">
          {children ?? "Nothing in this Nest has this address. It may have been moved or deleted."}
        </p>
        {actions ? <div className="mt-6 flex flex-wrap justify-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}
