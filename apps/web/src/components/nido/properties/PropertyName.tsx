import type { FieldType } from "@nido/core/fields-contract";
import { UiIcon } from "@nido/ui";
import { useState } from "react";
import type { SaveResult } from "../collection/use-item-saves";
import { PROPERTY_KINDS } from "./property-kinds";
import { PropertyInput } from "./PropertyInput";

/**
 * A property's name being typed, for a new property or a new name. Enter or clicking away saves it;
 * a name that can't be saved stays, with why under it. A blank one, or Escape, changes nothing.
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
  const [typed, setTyped] = useState(name);
  const [problem, setProblem] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  const send = async (left: boolean) => {
    const wanted = typed.trim();
    if (wanted === "" || wanted === name) return onClose(left);
    // Refused already: only another edit or Enter sends it again.
    if (left && refused) return;
    setBusy(true);
    const result = await onSave(wanted);
    if (result.saved) return;
    setBusy(false);
    setRefused(true);
    setProblem(result.problem);
  };
  return (
    <div className="relative -ml-2">
      <UiIcon
        icon={PROPERTY_KINDS[type ?? "text"].icon}
        size={16}
        className="text-muted-foreground absolute top-2.25 left-2 max-sm:top-3"
      />
      <PropertyInput
        label="Property name"
        value={typed}
        error={problem}
        busy={busy}
        className="pl-8 font-medium"
        onChange={(next) => {
          setTyped(next);
          setProblem(null);
          setRefused(false);
        }}
        onSend={(left) => void send(left)}
        onCancel={() => onClose(false)}
      />
    </div>
  );
}
