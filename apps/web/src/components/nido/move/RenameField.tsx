import type { ItemSummary } from "@nido/core/content-contract";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { InlineCodeText } from "../InlineCodeText";
import type { Renaming } from "./move-actions";

/** The part before a file's extension; all of a folder's name. */
export function nameStemLength(item: Pick<ItemSummary, "kind" | "name">): number {
  const dot = item.name.lastIndexOf(".");
  return item.kind === "container" || dot <= 0 ? item.name.length : dot;
}

/**
 * An item's name as a field, opened with the name before the extension selected. Enter, or clicking
 * away, renames; Escape puts the old name back. While Core checks the name it can't be changed, and
 * a name Core refuses keeps the field open with why under it.
 */
export function RenameField({
  renaming,
  placeholder,
  className,
}: {
  renaming: Pick<Renaming, "error" | "busy" | "onRename" | "onCancel" | "onEdit"> & {
    /** A new item's field starts empty: `{ kind: "file", name: "" }`. */
    item: Pick<ItemSummary, "kind" | "name">;
  };
  placeholder?: string;
  className?: string;
}) {
  const { item, error, busy, onRename, onCancel, onEdit } = renaming;
  const [name, setName] = useState(item.name);
  const errorId = useId();
  const field = useRef<HTMLInputElement>(null);
  // Once, as it opens: the name before the extension is selected, ready to type over.
  const stem = useRef(nameStemLength(item));
  useEffect(() => {
    field.current?.focus();
    field.current?.setSelectionRange(0, stem.current);
    // Selecting a long name can scroll to the caret. Keep the beginning visible.
    if (field.current) field.current.scrollLeft = 0;
  }, []);
  // Losing focus submits the name, even if the user just pressed the padding.
  // Buttons and links still need to take focus.
  useEffect(() => {
    const row = field.current?.closest(".nido-rename-row");
    const keepFocus = (event: Event) => {
      const pressed = event.target instanceof Element ? event.target : null;
      if (pressed === field.current || pressed?.closest("a, button")) return;
      event.preventDefault();
    };
    row?.addEventListener("mousedown", keepFocus);
    return () => row?.removeEventListener("mousedown", keepFocus);
  }, []);

  return (
    <div data-rename-field className={cn("relative min-w-0 flex-1", className)}>
      <input
        ref={field}
        aria-label="Name"
        placeholder={placeholder}
        value={name}
        readOnly={busy}
        aria-busy={busy || undefined}
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : errorId}
        autoComplete="off"
        spellCheck={false}
        className="placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground block w-full min-w-0 bg-transparent outline-none"
        onChange={(event) => {
          setName(event.target.value);
          onEdit();
        }}
        onKeyDown={(event) => {
          // Keys typed here, such as F2 and the arrows in a list, must not reach the item's own
          // shortcuts.
          event.stopPropagation();
          if (event.key === "Enter") {
            event.preventDefault();
            if (!busy) onRename(name);
          } else if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
        // Clicking away renames. Leaving the window doesn't: the field is still there on return.
        onBlur={() => {
          if (!busy && document.hasFocus()) onRename(name);
        }}
        // A click in the field stays there, rather than opening the item it's drawn over.
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      />
      {error === null ? null : (
        <div
          id={errorId}
          role="alert"
          className="bg-popover text-destructive-text border-destructive text-navigation rounded-notice absolute inset-x-0 top-full z-20 mt-2 flex flex-col gap-1 border px-2 py-1.5 font-normal shadow-(--field-problem-shadow)"
        >
          {error.split("\n").map((line) => (
            <p key={line}>
              <InlineCodeText message={line} />
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
