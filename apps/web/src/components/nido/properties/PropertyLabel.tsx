import type { FieldType, PageField } from "@nido/core/fields-contract";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  UiIcon,
} from "@nido/ui";
import { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { ignoreHeldEnter } from "../collection/held-enter";
import { openKeyboardMenuUnder } from "../ItemContextMenu";
import { useMediaQuery } from "../use-media-query";
import { kindRows, MenuSections, type MenuRow, type MenuSection } from "./menu-sections";
import { MenuPanel } from "./MenuPanel";
import { PROPERTY_KINDS } from "./property-kinds";

const PHONE = "(max-width: 639px)";
const PARTS = {
  Item: ContextMenuItem,
  Label: ContextMenuLabel,
  Separator: ContextMenuSeparator,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
};
const LABEL =
  "text-muted-foreground rounded-choice-preview -ml-2 flex min-h-8.5 w-[calc(100%+0.5rem)] min-w-0 items-center gap-2 px-2 py-1.5 text-left leading-5 font-medium max-sm:min-h-10 sm:w-full";

/**
 * A property's name and its type's icon. A right-click, a long press, or Enter on it opens its menu:
 * Rename, Type and Delete. On a phone the menu is a panel.
 */
export function PropertyLabel({
  field: { name, definition },
  collection,
  editable,
  onRename,
  onChangeKind,
  onRemove,
}: {
  field: PageField;
  /** The title of the Collection that defines it, or null. */
  collection: string | null;
  editable: boolean;
  onRename(): void;
  onChangeKind(kind: FieldType): void;
  /** `label` is the name's button, which takes the focus back after a question. */
  onRemove(label: HTMLElement | null): void;
}) {
  const phone = useMediaQuery(PHONE);
  const [panel, setPanel] = useState(false);
  const label = useRef<HTMLButtonElement>(null);
  // Rename opens a field in the label's place, which has the focus as the menu closes.
  const renames = useRef(false);
  const content = (
    <>
      <UiIcon icon={PROPERTY_KINDS[definition?.type ?? "text"].icon} size={16} />
      <span className="min-w-0 truncate">{name}</span>
    </>
  );
  if (!editable) return <div className={LABEL}>{content}</div>;

  const rename: MenuRow = {
    label: "Rename",
    icon: "ui.action.rename",
    onPick: () => {
      renames.current = true;
      onRename();
    },
  };
  const sections: MenuSection[] = [
    {
      rows: [
        // A property with no type has no definition to rename.
        ...(definition ? [rename] : []),
        {
          label: "Type",
          icon: "ui.property.change-kind",
          rows: kindRows(onChangeKind, definition?.type),
        },
      ],
    },
    {
      rows: [
        {
          label: "Delete property",
          icon: "ui.action.move-to-trash",
          destructive: true,
          onPick: () => onRemove(label.current),
        },
      ],
      note: collection === null ? undefined : `Changes apply to all pages in “${collection}”.`,
    },
  ];
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger
          asChild
          onContextMenu={(event) => {
            if (phone) {
              event.preventDefault();
              setPanel(true);
            } else {
              openKeyboardMenuUnder(event, event.currentTarget);
            }
          }}
        >
          <button
            ref={label}
            type="button"
            aria-haspopup="menu"
            className={cn(
              LABEL,
              "data-popup-open:bg-accent data-popup-open:text-foreground focus-visible:ring-ring cursor-default outline-none select-none [-webkit-touch-callout:none] focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset",
              panel && "bg-accent text-foreground",
            )}
            onKeyDown={ignoreHeldEnter}
            // Enter or Space, not a press.
            onClick={({ detail, currentTarget }) => {
              if (detail !== 0) return;
              const { left, bottom } = currentTarget.getBoundingClientRect();
              currentTarget.dispatchEvent(
                new MouseEvent("contextmenu", {
                  bubbles: true,
                  cancelable: true,
                  clientX: left,
                  clientY: bottom,
                }),
              );
            }}
          >
            {content}
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent
          aria-label={name}
          className="w-67.5"
          onCloseAutoFocus={(event) => {
            if (renames.current) event.preventDefault();
            renames.current = false;
          }}
        >
          <MenuSections sections={sections} parts={PARTS} />
        </ContextMenuContent>
      </ContextMenu>
      {panel ? (
        <MenuPanel
          title={name}
          sections={sections}
          returnFocus={label}
          onClose={() => setPanel(false)}
        />
      ) : null}
    </>
  );
}
