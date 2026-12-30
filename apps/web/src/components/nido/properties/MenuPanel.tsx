import { Button, UiIcon } from "@nido/ui";
import { useState, type RefObject } from "react";
import { PhonePanel, PhonePanelBody } from "../PhonePanel";
import { PanelSections, type MenuRow, type MenuSection } from "./menu-sections";

/** A menu on a phone: a panel at the bottom of the screen. A row's own rows open in its place. */
export function MenuPanel({
  title,
  sections,
  returnFocus,
  onClose,
}: {
  title: string;
  sections: MenuSection[];
  returnFocus: RefObject<HTMLElement | null>;
  onClose(): void;
}) {
  const [open, setOpen] = useState<{ label: string; rows: MenuRow[] } | null>(null);
  const back = open && (
    <Button variant="ghost" size="sm" className="-ml-3" onClick={() => setOpen(null)}>
      <UiIcon icon="ui.navigation.back" />
      <span className="sr-only">Back to {title}, from</span>
      {open.label}
    </Button>
  );
  // A picked row closes the panel first, so what it opens can take the focus.
  const closing = (row: MenuRow): MenuRow =>
    "rows" in row
      ? { ...row, rows: row.rows.map(closing) }
      : {
          ...row,
          onPick: () => {
            onClose();
            row.onPick();
          },
        };
  const shown = open ? [{ rows: open.rows }] : sections;
  return (
    <PhonePanel title={back ?? title} onClose={onClose} returnFocus={returnFocus}>
      <PhonePanelBody>
        <PanelSections
          sections={shown.map((section) => ({ ...section, rows: section.rows.map(closing) }))}
          onOpen={setOpen}
        />
      </PhonePanelBody>
    </PhonePanel>
  );
}
