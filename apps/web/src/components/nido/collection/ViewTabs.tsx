import type { CollectionView, ViewLayout } from "@nido/core/fields-contract";
import type { IconRoleId } from "@nido/core/icon-roles";
import { UiIcon } from "@nido/ui";
import { useRef, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

const LAYOUT_ICONS: Record<ViewLayout | "gallery", IconRoleId> = {
  table: "ui.layout.table",
  list: "ui.layout.list",
  board: "ui.layout.board",
  calendar: "ui.layout.calendar",
  timeline: "ui.layout.timeline",
  gallery: "ui.layout.grid",
};

/** The element ID of the tab at `index`, which names the panel under the tabs. */
export const viewTabId = (id: string, index: number) => `${id}-tab-${index}`;

/**
 * A Collection's views as tabs, each with its layout's icon. The arrow keys, Home and End move
 * between them and show the view they land on. Where they don't fit, they scroll sideways.
 */
export function ViewTabs({
  id,
  panelId,
  views,
  active,
  onChange,
}: {
  id: string;
  panelId: string;
  views: readonly CollectionView[];
  /** The shown view's name. */
  active: string;
  onChange(view: string): void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const at = views.findIndex(({ name }) => name === active);
    const last = views.length - 1;
    const to = {
      ArrowLeft: at <= 0 ? last : at - 1,
      ArrowRight: at >= last ? 0 : at + 1,
      Home: 0,
      End: last,
    }[event.key];
    const view = to === undefined ? undefined : views[to];
    if (to === undefined || !view) return;
    event.preventDefault();
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
    onChange(view.name);
  };
  return (
    <div
      ref={list}
      role="tablist"
      aria-label="Views"
      className="border-border -mb-px flex items-center gap-0.5 overflow-x-auto border-b"
      onKeyDown={onKeyDown}
    >
      {views.map(({ name, layout }, index) => {
        const selected = name === active;
        return (
          <button
            key={name}
            id={viewTabId(id, index)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            className={cn(
              "text-ui-base focus-visible:ring-ring flex h-10 shrink-0 items-center gap-1.5 border-b-2 px-2.5 font-medium whitespace-nowrap outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset",
              selected
                ? "text-foreground border-foreground"
                : "text-muted-foreground hover:text-foreground border-transparent",
            )}
            onClick={() => onChange(name)}
          >
            <UiIcon icon={LAYOUT_ICONS[layout]} size="text" />
            {name}
          </button>
        );
      })}
    </div>
  );
}
