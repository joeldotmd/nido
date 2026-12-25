import { Button, UiIcon } from "@nido/ui";
import { cn } from "@/lib/utils";
import { InfoTooltip } from "./InfoTooltip";
import type { IconRoleId } from "@nido/core/icon-roles";

export type LayoutToggleOption<T extends string> = {
  value: T;
  label: string;
  icon: IconRoleId;
};

export function LayoutToggle<T extends string>({
  value,
  options,
  onChange,
  label = "Layout",
}: {
  value: T;
  options: readonly LayoutToggleOption<T>[];
  onChange(value: T): void;
  label?: string;
}) {
  return (
    <div
      className="border-divider rounded-navigation flex items-center gap-0.5 overflow-hidden border p-0.5"
      role="group"
      aria-label={label}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <InfoTooltip key={option.value} label={option.label}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={option.label}
              aria-pressed={selected}
              onClick={() => onChange(option.value)}
              className={cn(
                "rounded-icon-button focus-visible:ring-1",
                selected && "bg-accent text-accent-foreground",
              )}
            >
              <UiIcon icon={option.icon} active={selected} />
            </Button>
          </InfoTooltip>
        );
      })}
    </div>
  );
}
