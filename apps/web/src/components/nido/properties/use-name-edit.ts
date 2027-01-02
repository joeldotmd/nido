import { useState } from "react";
import type { SaveResult } from "../collection/use-item-saves";

/**
 * Keep the typed name and show the error if saving fails. Close without saving if the name is blank
 * or unchanged.
 */
export function useNameEdit({
  name = "",
  onSave,
  onClose,
}: {
  name?: string;
  /** After a successful save, the caller replaces the input with the saved name. */
  onSave(name: string, left: boolean): Promise<SaveResult>;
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
    const result = await onSave(wanted, left);
    if (result.saved) return;
    setBusy(false);
    setRefused(true);
    setProblem(result.problem);
  };
  return {
    typed,
    problem,
    busy,
    change: (next: string) => {
      setTyped(next);
      setProblem(null);
      setRefused(false);
    },
    send: (left: boolean) => void send(left),
    /** Edit again after a save, from the saved name. */
    reopen: (saved: string) => {
      setTyped(saved);
      setBusy(false);
    },
  };
}
