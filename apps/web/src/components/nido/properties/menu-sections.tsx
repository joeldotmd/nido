import type { FieldType } from "@nido/core/fields-contract";
import type { IconRoleId } from "@nido/core/icon-roles";
import { UiIcon } from "@nido/ui";
import { Fragment, type ComponentType, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { OFFERED_KINDS, PROPERTY_KINDS } from "./property-kinds";

/** A row of a property's menu, drawn in a menu, or on a phone in a panel. */
export type MenuRow = {
  label: string;
  icon: IconRoleId;
  /** Shown at the row's end. */
  detail?: string;
  /** Marks a hidden property, with a crossed-out eye at the row's end. */
  hidden?: boolean;
  current?: boolean;
  destructive?: boolean;
} & ({ onPick(): void } | { rows: MenuRow[] });

/** Rows under a heading, with a note after them. */
export type MenuSection = { heading?: string; rows: MenuRow[]; note?: string };

/** The kinds a property can have; `current` is ticked, and listed even when it isn't offered. */
export function kindRows(
  onPick: (kind: FieldType) => void,
  current: FieldType | null = null,
): MenuRow[] {
  const listed = current === null || OFFERED_KINDS.includes(current);
  return (listed ? OFFERED_KINDS : [current, ...OFFERED_KINDS]).map((kind) => ({
    label: PROPERTY_KINDS[kind].label,
    icon: PROPERTY_KINDS[kind].icon,
    current: kind === current,
    onPick: () => onPick(kind),
  }));
}

type Parts = {
  Item: ComponentType<{
    variant?: "default" | "destructive";
    onSelect(): void;
    children: ReactNode;
  }>;
  Label: ComponentType<{ children: ReactNode; className?: string }>;
  Separator: ComponentType;
  Sub: ComponentType<{ children: ReactNode }>;
  SubTrigger: ComponentType<{ children: ReactNode }>;
  SubContent: ComponentType<{ children: ReactNode }>;
};

/** The sections in a dropdown's or a context menu's own parts. */
export function MenuSections({ sections, parts }: { sections: MenuSection[]; parts: Parts }) {
  const { Item, Label, Separator, Sub, SubTrigger, SubContent } = parts;
  const draw = (row: MenuRow) =>
    "rows" in row ? (
      <Sub key={row.label}>
        <SubTrigger>
          <UiIcon icon={row.icon} />
          {row.label}
          {row.detail === undefined ? null : <Detail text={row.detail} />}
        </SubTrigger>
        <SubContent>{row.rows.map(draw)}</SubContent>
      </Sub>
    ) : (
      <Item
        key={row.label}
        variant={row.destructive ? "destructive" : "default"}
        onSelect={row.onPick}
      >
        <RowContent row={row} />
      </Item>
    );
  return sections.map((section, index) => (
    <Fragment key={index}>
      {index > 0 ? <Separator /> : null}
      {section.heading === undefined ? null : <Label>{section.heading}</Label>}
      {section.rows.map(draw)}
      {section.note === undefined ? null : (
        <Label className="max-w-64 whitespace-normal">{section.note}</Label>
      )}
    </Fragment>
  ));
}

/** The sections as a phone panel's rows. `onOpen` shows a row's own rows in the panel's place. */
export function PanelSections({
  sections,
  onOpen,
}: {
  sections: MenuSection[];
  onOpen(row: { label: string; rows: MenuRow[] }): void;
}) {
  return sections.map((section, index) => (
    <div
      key={index}
      role="group"
      aria-label={section.heading}
      className={cn(index > 0 && "border-border mt-1 border-t pt-1")}
    >
      {section.heading === undefined ? null : (
        <p aria-hidden="true" className="text-muted-foreground text-sheet px-3 pt-2 pb-1">
          {section.heading}
        </p>
      )}
      {section.rows.map((row) => (
        <button
          key={row.label}
          type="button"
          aria-current={row.current || undefined}
          className={cn(
            "text-menu rounded-menu-item flex min-h-11 w-full items-center gap-3 px-3 text-left outline-none",
            row.destructive
              ? "text-destructive-text hover:bg-(--destructive-tint) focus-visible:bg-(--destructive-tint)"
              : "hover:bg-accent focus-visible:bg-accent [&>svg]:text-muted-foreground",
          )}
          onClick={() => ("rows" in row ? onOpen(row) : row.onPick())}
        >
          <RowContent row={row} />
          {"rows" in row ? <UiIcon icon="ui.menu.submenu" className="ml-auto" /> : null}
        </button>
      ))}
      {section.note === undefined ? null : (
        <p className="text-muted-foreground text-sheet px-3 pt-1 pb-2">{section.note}</p>
      )}
    </div>
  ));
}

/** It takes the free space, so it ends next to a submenu's arrow. */
function Detail({ text }: { text: string }) {
  return (
    <>
      {/* Separates the two for screen readers. */}{" "}
      <span className="text-muted-foreground flex-1 pl-4 text-right">{text}</span>
    </>
  );
}

function RowContent({ row }: { row: MenuRow }) {
  return (
    <>
      <UiIcon icon={row.icon} />
      <span className="min-w-0 truncate">{row.label}</span>
      {row.detail === undefined ? null : <Detail text={row.detail} />}
      {row.hidden ? (
        <>
          <span className="sr-only">Hidden</span>
          <UiIcon icon="ui.property.hidden" className="text-muted-foreground ml-auto" />
        </>
      ) : null}
      {row.current ? <UiIcon icon="ui.menu.checked" className="ml-auto" /> : null}
    </>
  );
}
