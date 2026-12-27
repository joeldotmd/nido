import type { FieldValue, PageField } from "@nido/core/fields-contract";
import { Checkbox, toast } from "@nido/ui";
import { useRef, useState } from "react";
import type { ViewItem } from "@/api/collection-queries";
import { ChoiceChip } from "./ChoiceChip";
import { EditableCell } from "./EditableCell";
import { canBeTyped, fieldText, isTooLarge, readFieldText, typedText } from "./field-text";
import { useItemSaves } from "./use-item-saves";

/** A property's value in a row: choices as chips, a checkbox, and anything else as text to edit. */
export function ValueCell({ item, field }: { item: ViewItem; field: PageField }) {
  const { name, definition, value } = field;
  const { saveValue } = useItemSaves(item);
  const type = definition?.type ?? null;
  const property = { name, type, shown: value };
  // Check the save against the value when the cell opened. Once it was changed elsewhere, check the
  // retry against the latest displayed value.
  const startedFrom = useRef<FieldValue | null>(null);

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
        checked={value.kind === "checkbox" && value.checked}
        onSave={(checked) => saveValue(property, checked)}
      />
    );
  }
  if (type === "status" || type === "single-choice" || type === "multi-choice") {
    if (value.kind === "written")
      return <span className="block truncate px-2.5">{fieldText(value)}</span>;
    const choices =
      value.kind === "choice" ? [value.choice] : value.kind === "choices" ? value.choices : [];
    return (
      <span className="flex items-center gap-1 overflow-hidden px-2.5">
        {choices.map((choice) => (
          <ChoiceChip key={choice} name={choice} definition={definition} />
        ))}
      </span>
    );
  }
  if (!canBeTyped(type, value)) {
    return <span className="block truncate px-2.5">{fieldText(value)}</span>;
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
      onOpen={() => {
        startedFrom.current = value;
      }}
      onSave={(typed) => {
        const read = readFieldText(type, typed, value);
        if ("problem" in read) return read;
        const shown = startedFrom.current ?? value;
        return saveValue({ ...property, shown }, read.value).then((result) => {
          if (!result.saved && result.changedElsewhere) startedFrom.current = null;
          return result;
        });
      }}
    />
  );
}

/** The saved value for its own text, and what was typed as it is until it's saved. */
const shownAs = (text: string, saved: FieldValue): FieldValue =>
  text === typedText(saved) ? saved : { kind: "text", text };

function CheckboxCell({
  label,
  checked,
  onSave,
}: {
  label: string;
  checked: boolean;
  onSave(checked: boolean): ReturnType<ReturnType<typeof useItemSaves>["saveValue"]>;
}) {
  // What was sent, shown until the saved value changes from what it was.
  const [sent, setSent] = useState<{ from: boolean } | null>(null);
  // Clear the pending checkbox state when the saved value changes so a later change back is
  // visible.
  if (sent && sent.from !== checked) setSent(null);
  return (
    <span className="flex px-2.5">
      <Checkbox
        aria-label={label}
        checked={sent?.from === checked ? !checked : checked}
        onCheckedChange={(next) => {
          setSent(next === checked ? null : { from: checked });
          void onSave(next).then((result) => {
            if (result.saved) return;
            setSent(null);
            if (result.problem !== null) toast.add({ title: result.problem });
          });
        }}
      />
    </span>
  );
}
