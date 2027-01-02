import { useRef, useState } from "react";
import { sayNotSaved } from "../collection/say-not-saved";
import type { SaveResult } from "../collection/use-item-saves";

/**
 * A value changed in a menu its button opens. What was picked shows at once while it saves, and a
 * refusal shows in a toast.
 */
export function useValueMenu<Picked, Saved>({
  failed,
  value,
  startOpen = false,
}: {
  /** What a notice says when it wasn't saved. */
  failed: string;
  value: Saved;
  startOpen?: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  // What was picked, until its save and the read after it are done.
  const [sent, setSent] = useState<{ value: Picked } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  /**
   * Leaves the open menu as a click elsewhere does, but for where the focus goes. `ValuePanel`
   * sets it.
   */
  const leaving = useRef<((away: boolean) => void) | null>(null);
  const openedWith = useRef(value);
  return {
    button,
    open,
    sent,
    leaving,
    /** Save against the value displayed when the menu opened. */
    openedWith,
    /** The button's click. The open menu leaves a press on its button to it. */
    toggle: () => {
      if (open) return leaving.current?.(false);
      openedWith.current = value;
      setOpen(true);
    },
    /** `away` when the focus went elsewhere, so it stays there. */
    close: (away: boolean) => {
      setOpen(false);
      if (!away) button.current?.focus();
    },
    send: (picked: Picked, sent: Promise<SaveResult>) => {
      const sending = { value: picked };
      setSent(sending);
      void sent.then((result) => {
        setSent((now) => (now === sending ? null : now));
        sayNotSaved(failed, result);
      });
    },
  };
}
