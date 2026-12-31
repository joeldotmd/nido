import { SETTING_CHOICES } from "@nido/core/setting-choices";
import type { IconRoleId } from "@nido/core/icon-roles";
import { UiIcon } from "@nido/ui";
import { useEffect, useRef, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { PropertyMenu } from "./PropertyMenu";
import type { PropertyLayout } from "./use-property-layout";

const ICONS: Record<PropertyLayout, IconRoleId> = {
  full: "ui.property.layout-full",
  compact: "ui.property.layout-compact",
  minimized: "ui.property.layout-minimized",
  hidden: "ui.property.hidden",
};

/**
 * Picks how a page shows its properties. It shows with the pointer or the keyboard on it or its
 * `group/layout`, and always on a touch screen.
 */
export function PropertyLayoutMenu({
  layout,
  icon,
  align,
  movesFocus,
  className,
  onLayout,
}: {
  layout: PropertyLayout;
  icon: IconRoleId;
  align?: "start" | "end";
  /** Move focus to the replacement menu button when switching to or from Hidden. */
  movesFocus?: RefObject<boolean>;
  className?: string;
  onLayout(layout: PropertyLayout): void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!movesFocus?.current) return;
    movesFocus.current = false;
    button.current?.focus();
  }, [movesFocus]);
  return (
    <PropertyMenu
      label="Property layout"
      title="Property layout"
      sections={[
        {
          heading: "Properties",
          rows: SETTING_CHOICES["pages.propertyLayout"].map(({ value, label }) => ({
            label,
            icon: ICONS[value],
            current: value === layout,
            onPick: () => onLayout(value),
          })),
        },
      ]}
      button={button}
      align={align}
      className={cn(
        "text-muted-foreground hover:bg-accent hover:text-foreground data-popup-open:bg-accent data-popup-open:text-foreground focus-visible:ring-ring rounded-choice-preview inline-flex size-7 shrink-0 items-center justify-center opacity-0 outline-none group-hover/layout:opacity-100 focus-visible:opacity-100 focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset data-popup-open:opacity-100 max-sm:size-10 max-sm:opacity-100 [@media(hover:none)]:opacity-100",
        className,
      )}
      menuClassName="w-52"
    >
      <UiIcon icon={icon} />
    </PropertyMenu>
  );
}
