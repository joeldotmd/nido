import type { PageField } from "@nido/core/fields-contract";
import { Checkbox } from "@nido/ui";
import { useEffect, useRef, useState } from "react";
import type { ViewItem } from "@/api/collection-queries";
import { cn } from "@/lib/utils";
import { isDateType } from "../properties/date-fields";
import { DateValue } from "../properties/DateValue";
import { ChoiceCell } from "./ChoiceCell";
import { EditableCell } from "./EditableCell";
import { canBeEdited, fieldText, isTooLarge } from "./field-text";
import { couldnt, saving } from "./field-sentences";
import { sayNotSaved } from "./say-not-saved";
import type { PropertyOwner } from "./use-property-changes";
import { UnavailableValue } from "./UnavailableValue";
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
  const { saveValue } = useItemSaves(placeOf(item), { owner, title: item.title });
  const type = definition?.type ?? null;
  const property = { name, type, shown: value };
  const failed = couldnt(saving(name, item.title));
  const typed = useTypedSave({ name, type, value }, saveValue);

  if (isTooLarge(item.cut, field)) {
    return (
      <UnavailableValue
        className="text-ui-sm relative block h-full w-full truncate px-2.5"
        before={<span className="sr-only">{name}: </span>}
      />
    );
  }
  if (type === "checkbox" && value.kind !== "written") {
    return (
      <CheckboxCell
        label={name}
        checked={value.kind === "checkbox" && value.checked}
        failed={failed}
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
        definition={definition}
        value={value}
        owner={owner}
        failed={failed}
        onSave={(picked, added) => saveValue({ ...property, added }, picked)}
      />
    );
  }
  if (isDateType(type)) {
    return (
      <DateValue
        type={type}
        label={name}
        value={value}
        className="focus-visible:ring-ring h-full w-full cursor-pointer truncate px-2.5 text-left outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset"
        after={null}
        failed={failed}
        onSave={(next, shown) => saveValue({ ...property, shown }, next)}
      />
    );
  }
  return (
    <EditableCell
      label={name}
      failed={failed}
      text={fieldText(value)}
      show={(text) => text}
      {...typed}
    />
  );
}

export function CheckboxCell({
  label,
  checked,
  className = "px-2.5",
  startFocused = false,
  failed = couldnt(saving(label)),
  onSave,
}: {
  label: string;
  checked: boolean;
  className?: string;
  /** Takes the focus as it appears. */
  startFocused?: boolean;
  /** What a notice says when it wasn't saved. */
  failed?: string;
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
            sayNotSaved(failed, result);
          });
        }}
      />
    </span>
  );
}
