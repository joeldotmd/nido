import type { HTMLInputTypeAttribute } from "react";
import { cn } from "@/lib/utils";
import { CellInput } from "./CellInput";
import type { SaveResult } from "./use-item-saves";
import { useTextEdit } from "./use-text-edit";

/** A cell's text, changed in place (`useTextEdit`): a click, or Enter on it, opens an input. */
export function EditableCell({
  label,
  itemTitle,
  text,
  show,
  type,
  className,
  undone,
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
  /** Changes after Undo or Redo, so the cell stops showing what was typed. */
  undone?: number;
  /** Called when the cell opens for editing, before the first change. */
  onOpen?(): void;
  /** Null when there's nothing to save, such as a blank title. */
  onSave(typed: string): Promise<SaveResult> | { problem: string } | null;
}) {
  const { current, draft, problem, button, open, change, send, cancel } = useTextEdit({
    text,
    itemTitle,
    undone,
    onOpen,
    onSave,
  });
  const shown = show(current);

  if (draft !== null) {
    return (
      <CellInput
        label={label}
        type={type}
        value={draft.typed}
        error={problem}
        focus={!draft.refused}
        onChange={change}
        onSend={send}
        onCancel={cancel}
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
      onClick={open}
    >
      {shown}
    </button>
  );
}
