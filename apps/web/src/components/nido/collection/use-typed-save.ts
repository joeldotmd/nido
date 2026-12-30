import type { FieldType, FieldValue } from "@nido/core/fields-contract";
import { useRef } from "react";
import { readFieldText } from "./field-text";
import type { useItemSaves } from "./use-item-saves";

/** Return the handlers `useTextEdit` uses to start an edit and save the typed value. */
export function useTypedSave(
  { name, type, value }: { name: string; type: FieldType | null; value: FieldValue },
  saveValue: ReturnType<typeof useItemSaves>["saveValue"],
) {
  // Keep checking against the value shown when the input opened. Use the latest displayed value for
  // retries only after a conflict with another edit.
  const startedFrom = useRef<FieldValue | null>(value);
  return {
    onOpen: () => {
      startedFrom.current = value;
    },
    onSave: (typed: string) => {
      const read = readFieldText(type, typed, value);
      if ("problem" in read) return read;
      const shown = startedFrom.current ?? value;
      return saveValue({ name, type, shown }, read.value).then((result) => {
        if (!result.saved && result.changedElsewhere) startedFrom.current = null;
        return result;
      });
    },
  };
}
