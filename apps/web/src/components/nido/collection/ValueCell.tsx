import type { FieldValue, PageField } from "@nido/core/fields-contract";
import { Checkbox } from "@nido/ui";
import { useEffect, useRef, useState } from "react";
import type { ViewItem } from "@/api/collection-queries";
import { cn } from "@/lib/utils";
import { ChoiceCell } from "./ChoiceCell";
import { EditableCell } from "./EditableCell";
import { canBeEdited, fieldText, isTooLarge, typedText } from "./field-text";
import { sayNotSaved } from "./say-not-saved";
import type { PropertyOwner } from "./use-property-changes";
import { useItemSaves } from "./use-item-saves";
import { placeOf } from "./use-page-turns";
import { useTypedSave } from "./use-typed-save";

/** A property's value in a row: choices as chips, a checkbox, and anything else as text to edit. */
export function ValueCell({
  item,
  field,
  owner,
}: {
  item: ViewItem;
  field: PageField;
  /** The page whose file defines the property. */
  owner: PropertyOwner;
}) {
  const { name, definition, value } = field;
  const { saveValue } = useItemSaves(placeOf(item));
  const type = definition?.type ?? null;
  const property = { name, type, shown: value };
  const typed = useTypedSave({ name, type, value }, saveValue);

  if (isTooLarge(item.cut, field)) {
    return (
      <span className="text-muted-foreground text-ui-sm block truncate px-2.5">
        This value can't be shown or edited here.
      </span>
    );
  }
  if (type === "checkbox" && value.kind !== "written") {
    return (
      <CheckboxCell
        label={name}
        itemTitle={item.title}
        checked={value.kind === "checkbox" && value.checked}
        onSave={(checked) => saveValue(property, checked)}
      />
    );
  }
  if (!canBeEdited(type, value)) {
    return <span className="block truncate px-2.5">{fieldText(value)}</span>;
  }
  if (definition && (type === "status" || type === "single-choice" || type === "multi-choice")) {
    return (
      <ChoiceCell
        item={item}
        definition={definition}
        value={value}
        owner={owner}
        onSave={(picked) => saveValue(property, picked)}
      />
    );
  }
  // A date input holds only a date, so a value that isn't one is changed as text.
  const isDate = type === "date" && value.kind !== "written";
  return (
    <EditableCell
      label={name}
      itemTitle={item.title}
      text={typedText(value)}
      show={(text) =>
        fieldText(isDate && text !== "" ? { kind: "date", date: text } : shownAs(text, value))
      }
      type={isDate ? "date" : "text"}
      {...typed}
    />
  );
}

/** The saved value for its own text, and what was typed as it is until it's saved. */
const shownAs = (text: string, saved: FieldValue): FieldValue =>
  text === typedText(saved) ? saved : { kind: "text", text };

export function CheckboxCell({
  label,
  itemTitle,
  checked,
  className = "px-2.5",
  startFocused = false,
  onSave,
}: {
  label: string;
  /** The page it's on, for when a change isn't saved. */
  itemTitle: string;
  checked: boolean;
  className?: string;
  /** Takes the focus as it appears. */
  startFocused?: boolean;
  onSave(checked: boolean): ReturnType<ReturnType<typeof useItemSaves>["saveValue"]>;
}) {
  // What was sent, shown until the saved value changes from what it was.
  const [sent, setSent] = useState<{ from: boolean } | null>(null);
  // Clear the pending checkbox state when the saved value changes so a later change back is
  // visible.
  if (sent && sent.from !== checked) setSent(null);
  const box = useRef<HTMLButtonElement>(null);
  const takesFocus = useRef(startFocused);
  useEffect(() => {
    if (takesFocus.current) box.current?.focus();
  }, []);
  return (
    <span className={cn("flex", className)}>
      <Checkbox
        ref={box}
        aria-label={label}
        checked={sent?.from === checked ? !checked : checked}
        onCheckedChange={(next) => {
          setSent(next === checked ? null : { from: checked });
          void onSave(next).then((result) => {
            if (result.saved) return;
            setSent(null);
            sayNotSaved(itemTitle, result);
          });
        }}
      />
    </span>
  );
}
