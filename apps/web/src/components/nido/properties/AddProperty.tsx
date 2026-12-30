import type { FieldType, PageField } from "@nido/core/fields-contract";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  UiIcon,
} from "@nido/ui";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { ignoreHeldEnter } from "../collection/held-enter";
import { useMediaQuery } from "../use-media-query";
import { kindRows, MenuSections, type MenuRow, type MenuSection } from "./menu-sections";
import { MenuPanel } from "./MenuPanel";
import { PROPERTY_KINDS } from "./property-kinds";

const PHONE = "(max-width: 639px)";
const PARTS = {
  Item: DropdownMenuItem,
  Label: DropdownMenuLabel,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
};
const BUTTON =
  "text-muted-foreground rounded-choice-preview hover:text-foreground data-popup-open:bg-accent data-popup-open:text-foreground focus-visible:ring-ring -ml-2 inline-flex min-h-8.5 items-center gap-2 py-1.5 pr-3 pl-2 font-medium outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset max-sm:min-h-10";

/** Adds a property: first the ones the page leaves out, then a new one by its type. */
export function AddProperty({
  left,
  collection,
  button,
  onShow,
  onNew,
}: {
  /** The properties the page doesn't show, being empty or hidden. */
  left: PageField[];
  /** The title of the page's Collection, or null. */
  collection: string | null;
  button: RefObject<HTMLButtonElement | null>;
  onShow(name: string): void;
  onNew(kind: FieldType): void;
}) {
  return (
    <AddPropertyMenu
      known={{
        heading: "Existing properties",
        rows: left.map(({ name, definition }) => ({
          label: name,
          icon: PROPERTY_KINDS[definition?.type ?? "text"].icon,
          hidden: definition?.show === "never",
          detail: definition?.show === "never" ? undefined : "Empty",
          onPick: () => onShow(name),
        })),
      }}
      knownOpens
      button={button}
      className={BUTTON}
      onNew={onNew}
    >
      <UiIcon icon="ui.action.add" size={16} />
      Add property
    </AddPropertyMenu>
  );
}

/**
 * List existing properties before the types available for a new property. On phones, show the menu in
 * a sheet.
 */
export function AddPropertyMenu({
  known,
  knownOpens = false,
  button,
  align = "start",
  className,
  onNew,
  children,
}: {
  /** The properties there are already, left out when there are none. */
  known: { heading: string; rows: Extract<MenuRow, { onPick(): void }>[] };
  /** Whether picking one of `known` opens a field, which then has the focus. */
  knownOpens?: boolean;
  button: RefObject<HTMLButtonElement | null>;
  align?: "start" | "end";
  className: string;
  onNew(kind: FieldType): void;
  /** What the button shows. */
  children: ReactNode;
}) {
  const phone = useMediaQuery(PHONE);
  const [panel, setPanel] = useState(false);
  // What's picked opens a field, which has the focus as the menu closes.
  const picked = useRef(false);
  const sections: MenuSection[] = [
    {
      heading: "New property",
      rows: kindRows((kind) => {
        picked.current = true;
        onNew(kind);
      }),
    },
  ];
  if (known.rows.length > 0) {
    sections.unshift({
      heading: known.heading,
      rows: known.rows.map((row) => ({
        ...row,
        onPick: () => {
          picked.current = knownOpens;
          row.onPick();
        },
      })),
    });
  }
  if (phone) {
    return (
      <>
        <button
          ref={button}
          type="button"
          aria-label="Add property"
          aria-haspopup="dialog"
          className={className}
          data-popup-open={panel ? "" : undefined}
          onKeyDown={ignoreHeldEnter}
          onClick={() => setPanel(true)}
        >
          {children}
        </button>
        {panel ? (
          <MenuPanel
            title="Add property"
            sections={sections}
            returnFocus={button}
            onClose={() => setPanel(false)}
          />
        ) : null}
      </>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          ref={button}
          type="button"
          aria-label="Add property"
          className={className}
          onKeyDown={ignoreHeldEnter}
        >
          {children}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className="w-67.5"
        onCloseAutoFocus={(event) => {
          if (picked.current) event.preventDefault();
          picked.current = false;
        }}
      >
        <MenuSections sections={sections} parts={PARTS} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
