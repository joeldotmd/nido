import { toast } from "@nido/ui";
import { useEffect, useLayoutEffect, useRef, useState, type HTMLInputTypeAttribute } from "react";
import { cn } from "@/lib/utils";
import { CellInput } from "./CellInput";
import { UNFINISHED_DATE } from "./field-text";
import type { SaveResult } from "./use-item-saves";

/**
 * `unfinished` marks a partial date. `refused` prevents a failed edit from being submitted again
 * when focus leaves the cell.
 */
type Draft = { typed: string; unfinished: boolean; refused: boolean };

/**
 * Click or press Enter to edit. Show the new text while it saves. If the cell scrolls out of view,
 * submit the draft. A failed save normally reopens the cell with an error. Show a toast instead if
 * the cell is gone or a new edit has started.
 */
export function EditableCell({
  label,
  itemTitle,
  text,
  show,
  type,
  className,
  onOpen,
  onSave,
}: {
  /** The column's name. */
  label: string;
  itemTitle: string;
  /** The saved text, which an edit starts from. */
  text: string;
  /** The text as the cell shows it, such as a date in words. */
  show(text: string): string;
  type?: HTMLInputTypeAttribute;
  className?: string;
  /** Called when the cell opens for editing, before the first change. */
  onOpen?(): void;
  /** Null when there's nothing to save, such as a blank title. */
  onSave(typed: string): Promise<SaveResult> | { problem: string } | null;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // What was sent, shown until the saved text changes from what it was.
  const [sent, setSent] = useState<{ from: string; typed: string } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const mounted = useRef(false);
  const sends = useRef(0);
  // Clear the pending text as soon as the saved text changes. Otherwise a later edit back to the
  // original text would stay hidden.
  if (sent && sent.from !== text) setSent(null);
  const current = sent?.from === text ? sent.typed : text;
  const shown = show(current);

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

  const sayNotSaved = (description: string) =>
    toast.add({ title: `The change to “${itemTitle}” wasn't saved.`, description });

  const send = (left: boolean, unfinished = draft?.unfinished) => {
    if (draft === null) return;
    const { typed } = draft;
    // Refused already: only another edit or Enter sends it again.
    if (left && draft.refused) return;
    const saving = unfinished
      ? { problem: UNFINISHED_DATE }
      : typed === current
        ? null
        : onSave(typed);
    if (saving === null) return close(!left);
    if ("problem" in saving) {
      if (!mounted.current) return sayNotSaved(saving.problem);
      setProblem(saving.problem);
      return setDraft({ ...draft, refused: true });
    }
    setSent({ from: text, typed });
    const turn = (sends.current += 1);
    close(!left);
    void saving.then((result) => {
      // A later edit of the cell replaces this one.
      if (result.saved || turn !== sends.current) return;
      if (mounted.current) setSent(null);
      if (mounted.current && !editing.current) {
        setDraft({ typed, unfinished: false, refused: true });
        setProblem(result.problem);
      } else if (result.problem !== null) sayNotSaved(result.problem);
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

  if (draft !== null) {
    return (
      <CellInput
        label={label}
        type={type}
        value={draft.typed}
        error={problem}
        focus={!draft.refused}
        onChange={(typed, unfinished) => {
          setDraft({ typed, unfinished, refused: false });
          setProblem(null);
        }}
        onSend={send}
        onCancel={() => close(true)}
      />
    );
  }
  return (
    <button
      ref={button}
      type="button"
      aria-label={`${label}: ${shown === "" ? "Empty" : shown}`}
      className={cn(
        "focus-visible:ring-ring h-full w-full cursor-text truncate px-2.5 text-left outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset",
        className,
      )}
      onClick={() => {
        setProblem(null);
        setDraft({ typed: current, unfinished: false, refused: false });
        onOpen?.();
      }}
    >
      {shown}
    </button>
  );
}
