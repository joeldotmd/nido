import type { FieldType } from "@nido/core/fields-contract";
import { UiIcon } from "@nido/ui";
import type { SaveResult } from "../collection/use-item-saves";
import { PROPERTY_KINDS } from "./property-kinds";
import { PropertyInput } from "./PropertyInput";
import { useNameEdit } from "./use-name-edit";

/**
 * A property's name being typed, for a new property or a new name. Enter or clicking away saves it;
 * a name that can't be saved stays, with why under it. A blank one, or Escape, changes nothing.
 * The name field and error share the row's grid so the error can span both columns.
 */
export function PropertyName({
  type,
  name = "",
  onSave,
  onClose,
}: {
  type: FieldType | null;
  name?: string;
  /** It closes itself by what a saved name changes. */
  onSave(name: string): Promise<SaveResult>;
  /** `left` when focus went elsewhere, rather than Enter or Escape. */
  onClose(left: boolean): void;
}) {
  const { typed, problem, busy, change, send } = useNameEdit({ name, onSave, onClose });
  return (
    <>
      <UiIcon
        icon={PROPERTY_KINDS[type ?? "text"].icon}
        size={16}
        className="text-muted-foreground col-start-1 row-start-1 mt-2.25 max-sm:mt-3"
      />
      <PropertyInput
        label="Property name"
        value={typed}
        error={problem}
        busy={busy}
        className="col-start-1 row-start-1 -ml-2 w-[calc(100%+0.5rem)] pl-8 font-medium"
        errorClassName="col-span-full row-start-2 -ml-2"
        onChange={change}
        onSend={send}
        onCancel={() => onClose(false)}
      />
    </>
  );
}
