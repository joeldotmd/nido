import type { ReactNode } from "react";
import { Input, Select, SelectTrigger } from "@nido/ui";
import { TextSkeleton } from "@/components/nido/TextSkeleton";
import { cn } from "@/lib/utils";

/**
 * Keep placeholder controls out of the tab order and accessibility tree until their values load.
 */
export const notReady = { inert: true, "aria-hidden": true } as const;

/** Show the select trigger with a gray bar in place of the selected value. */
export function SelectSkeleton({
  className,
  length = 12,
}: {
  className?: string;
  length?: number;
}) {
  return (
    <Select>
      <SelectTrigger {...notReady} className={className}>
        <TextSkeleton length={length} />
      </SelectTrigger>
    </Select>
  );
}

/** Align the placeholder with the number at the right edge of the field. */
export function NumberFieldSkeleton({ className }: { className?: string }) {
  return (
    <span {...notReady} className={cn("relative flex", className)}>
      <Input readOnly />
      <span className="text-field absolute inset-0 flex items-center justify-end px-(--field-padding-x)">
        <TextSkeleton length={3} />
      </span>
    </span>
  );
}

/** Share the border, corners, and dividers between the loading and loaded lists. */
export const settingsListClass = "rounded-card divide-y border-(length:--inset-border-width)";

/** Draw the list frame and call `row` for each of the `count` placeholders. */
export function SettingsListSkeleton({
  count,
  rowClassName,
  row,
}: {
  count: number;
  rowClassName: string;
  row(index: number): ReactNode;
}) {
  return (
    <div {...notReady} className={settingsListClass}>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={rowClassName}>
          {row(index)}
        </div>
      ))}
    </div>
  );
}
