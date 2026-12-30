import type { FieldType } from "@nido/core/fields-contract";
import { PROPERTY_KINDS } from "../properties/property-kinds";
import { useNameEdit } from "../properties/use-name-edit";
import { CellInput } from "./CellInput";
import type { SaveResult } from "./use-item-saves";

/** A new column's name being typed in its header (`useNameEdit`). */
export function NewColumnName({
  type,
  onSave,
  onClose,
}: {
  type: FieldType;
  onSave(name: string, left: boolean): Promise<SaveResult>;
  onClose(left: boolean): void;
}) {
  const { typed, problem, busy, change, send } = useNameEdit({ onSave, onClose });
  return (
    <CellInput
      label="Property name"
      icon={PROPERTY_KINDS[type].icon}
      value={typed}
      error={problem}
      busy={busy}
      onChange={change}
      onSend={send}
      onCancel={() => onClose(false)}
    />
  );
}
