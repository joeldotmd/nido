import { UiIcon } from "@nido/ui";
import { useRef, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { useFittingValues } from "./fitting-values";
import { PropertyLayoutMenu } from "./PropertyLayoutMenu";
import type { PropertyLayout } from "./use-property-layout";

/**
 * The line above a page's properties: an arrow that opens or closes them, and the menu that picks
 * their layout. In Compact, `values` are on it.
 */
export function PropertiesLine({
  layout,
  toggle,
  values,
  movesFocus,
  onToggle,
  onLayout,
}: {
  layout: PropertyLayout;
  toggle: RefObject<HTMLButtonElement | null>;
  values?: readonly { name: string; value: ReactNode }[];
  movesFocus?: RefObject<boolean>;
  onToggle(): void;
  onLayout(layout: PropertyLayout): void;
}) {
  const open = layout === "full";
  return (
    <div className="group/layout flex min-h-8.5 items-center gap-x-1.5 max-sm:min-h-10 max-sm:gap-x-0.5">
      <button
        ref={toggle}
        type="button"
        aria-expanded={open}
        className="text-muted-foreground rounded-choice-preview hover:text-foreground focus-visible:ring-ring -ml-2 inline-flex min-h-8.5 shrink-0 items-center gap-2 px-2 font-medium outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset max-sm:min-h-10"
        onClick={onToggle}
      >
        <UiIcon icon={open ? "ui.tree.expanded" : "ui.tree.collapsed"} size={16} />
        <span className={cn(values && "sr-only")}>Properties</span>
      </button>
      {values ? (
        <Values
          values={values}
          onMore={() => {
            onLayout("full");
            toggle.current?.focus();
          }}
        />
      ) : null}
      <PropertyLayoutMenu
        layout={layout}
        icon="ui.action.more"
        movesFocus={movesFocus}
        className="max-sm:ml-auto"
        onLayout={onLayout}
      />
    </div>
  );
}

/** Show as many values as fit on one line. The count opens the full list. */
function Values({
  values,
  onMore,
}: {
  values: readonly { name: string; value: ReactNode }[];
  onMore(): void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const count = useFittingValues(row, values.map(({ name }) => name).join("\n"));
  const more = values.length - count;
  return (
    <div
      ref={row}
      className="relative flex min-w-0 items-center gap-x-1.5 overflow-hidden max-sm:gap-x-0.5"
    >
      {values.map(({ name, value }, index) => (
        <div
          key={name}
          data-property={name}
          className={cn(
            "flex w-max shrink-0",
            index >= count ? "invisible absolute" : count === 1 && "max-w-full min-w-0 shrink",
          )}
        >
          {value}
        </div>
      ))}
      {more > 0 ? (
        <button
          type="button"
          aria-label={`${more} more ${more === 1 ? "property" : "properties"}`}
          className="text-muted-foreground ring-border hover:bg-accent hover:text-foreground focus-visible:ring-ring text-ui-sm rounded-control-sm shrink-0 px-2.25 leading-6 font-medium ring-(length:--control-border-width) outline-none ring-inset focus-visible:ring-(length:--focus-ring-width)"
          onClick={onMore}
        >
          +{more}
        </button>
      ) : null}
    </div>
  );
}
