import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { UNFINISHED_DATE } from "./field-text";
import { sayNotSaved } from "./say-not-saved";
import type { SaveResult } from "./use-item-saves";

/**
 * `unfinished` marks a partial date. After a failed save, `refused` prevents another attempt when
 * focus leaves the input.
 */
type Draft = { typed: string; unfinished: boolean; refused: boolean };

/**
 * Edit a table cell or page property in place. Show the draft while it saves. If the input leaves
 * the page, submit any pending edit. A failed save reopens the input with an error unless the input
 * is gone or a new edit has started. In those cases, show a toast.
 */
export function useTextEdit({
  text,
  itemTitle,
  startOpen = false,
  undone = 0,
  onOpen,
  onSave,
}: {
  /** Saved text at the start of the edit. */
  text: string;
  itemTitle: string;
  /** Opens the input at once. */
  startOpen?: boolean;
  /** When this counter changes, show the saved text again even if the view hasn’t refreshed. */
  undone?: number;
  /**
   * Called when the button opens the input. Skip this callback if `startOpen` opens it on the first
   * render.
   */
  onOpen?(): void;
  /** Null when there's nothing to save, such as a blank title. */
  onSave(typed: string): Promise<SaveResult> | { problem: string } | null;
}) {
  const [draft, setDraft] = useState<Draft | null>(
    startOpen ? { typed: text, unfinished: false, refused: false } : null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  // Show the submitted text until the saved value changes or the save is undone.
  const [sent, setSent] = useState<{ from: string; typed: string; undone: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const mounted = useRef(false);
  const sends = useRef(0);
  // Clear the pending text as soon as the saved text changes. Otherwise a later edit back to the
  // original text would stay hidden.
  const isPending = sent !== null && sent.from === text && sent.undone === undone;
  if (sent && !isPending) setSent(null);
  const current = isPending ? sent.typed : text;

  const close = (keepFocus: boolean) => {
    refocus.current = keepFocus;
    setDraft(null);
    setProblem(null);
  };
  useEffect(() => {
    if (draft !== null || !refocus.current) return;
    refocus.current = false;
    button.current?.focus();
  }, [draft]);

  const send = (left: boolean, unfinished = draft?.unfinished) => {
    if (draft === null) return;
    const { typed } = draft;
    // After a failed save, retry only on another edit or Enter.
    if (left && draft.refused) return;
    const saving = unfinished
      ? { problem: UNFINISHED_DATE }
      : typed === current
        ? null
        : onSave(typed);
    if (saving === null) {
      // In development, `StrictMode` runs the unmount effect on an input that stays.
      if (mounted.current) close(!left);
      return;
    }
    if ("problem" in saving) {
      if (!mounted.current) {
        return sayNotSaved(itemTitle, { saved: false, problem: saving.problem });
      }
      setProblem(saving.problem);
      return setDraft({ ...draft, refused: true });
    }
    setSent({ from: text, typed, undone });
    const turn = (sends.current += 1);
    close(!left);
    void saving.then((result) => {
      // Ignore a failed save if a newer edit has already been submitted.
      if (result.saved || turn !== sends.current) return;
      if (mounted.current) setSent(null);
      if (mounted.current && !editing.current) {
        setDraft({ typed, unfinished: false, refused: true });
        setProblem(result.problem);
      } else sayNotSaved(itemTitle, result);
    });
  };

  const latest = useRef(send);
  const editing = useRef(false);
  useLayoutEffect(() => {
    latest.current = send;
    editing.current = draft !== null;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      latest.current(true);
    };
  }, []);

  return {
    /** The text to display, including any pending edit. */
    current,
    /** The current draft, or null when the input is closed. */
    draft,
    problem,
    button,
    open: () => {
      setProblem(null);
      setDraft({ typed: current, unfinished: false, refused: false });
      onOpen?.();
    },
    change: (typed: string, unfinished = false) => {
      setDraft({ typed, unfinished, refused: false });
      setProblem(null);
    },
    send,
    cancel: () => close(true),
  };
}
