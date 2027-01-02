import type { FieldDefinition, FieldValue, FrontmatterValue } from "@nido/core/fields-contract";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { DeleteDialog } from "../trash/DeleteDialog";
import { ChoiceChip } from "./ChoiceChip";
import { ChoicePicker } from "./ChoicePicker";
import {
  changingChoice,
  couldnt,
  deleteChoiceText,
  saving,
  type ChoiceAction,
} from "./field-sentences";
import { choicesOf, fieldText } from "./field-text";
import { ignoreHeldEnter } from "./held-enter";
import { useChoiceChanges } from "./use-choice-changes";
import { sayNotSaved } from "./say-not-saved";
import type { SaveResult } from "./use-item-saves";
import type { PropertyOwner } from "./use-property-changes";
import { ValueTip } from "./ValueTip";

/** A property's choices as chips. A click opens the picker; what's picked shows while it saves. */
export function ChoiceCell({
  definition,
  value,
  owner,
  startOpen = false,
  className = "h-full overflow-hidden px-2.5",
  named = false,
  tip,
  before,
  after,
  failed = couldnt(saving(definition.name)),
  onSave,
}: {
  definition: FieldDefinition;
  value: FieldValue;
  owner: PropertyOwner;
  /** Opens the picker at once. */
  startOpen?: boolean;
  className?: string;
  /** Puts the property's name on top of the picker. */
  named?: boolean;
  tip?: string;
  /** Shown before the value, such as its property's icon. */
  before?: ReactNode;
  /** Shown after the saved value, such as what's wrong with it. */
  after?: ReactNode;
  /** What a notice says when the value wasn't saved. */
  failed?: string;
  /** `added` is the one new choice in `value`. */
  onSave(value: FrontmatterValue | null, added?: string): Promise<SaveResult>;
}) {
  const { name, type } = definition;
  const choices = useChoiceChanges(owner);
  // Keep the choice and page count until the confirmation dialog finishes fading out.
  const [asking, setAsking] = useState<{ choice: string; pages: number; open: boolean } | null>(
    null,
  );
  const closeQuestion = () => setAsking((last) => last && { ...last, open: false });
  const [open, setOpen] = useState(startOpen);
  // What was picked, until its save and the read after it are done.
  const [sent, setSent] = useState<string[] | null>(null);
  const sends = useRef(0);
  const button = useRef<HTMLButtonElement>(null);
  const picked = sent ?? choicesOf(value);
  // Not quite choices, such as a list with an empty item: as written, until something is picked.
  const written = sent === null && value.kind === "written" ? fieldText(value) : null;
  const shown = written ?? picked.join(", ");

  const close = (away: boolean) => {
    setOpen(false);
    if (!away) button.current?.focus();
  };
  const save = useRef(onSave);
  useLayoutEffect(() => {
    save.current = onSave;
  });
  /** A click can finish a rename and pick. The value is saved after it, with the new name. */
  const saveAfterRenames = async (next: string[], added?: string) => {
    const valueOf = (names: string[]) =>
      type === "multi-choice" && names.length > 0 ? names : (names[0] ?? null);
    const renaming = choices.afterRenames(next);
    if (!renaming) return onSave(valueOf(next), added);
    const names = await renaming;
    // The cell shows what the rename saved a moment after it was read.
    await new Promise((resolve) => setTimeout(resolve));
    return save.current(valueOf(names), added);
  };
  const pick = (next: string[]) => {
    setSent(next);
    const [added, ...others] = next.filter(
      (choice) =>
        !picked.includes(choice) && definition.choices.every((known) => known.name !== choice),
    );
    const turn = (sends.current += 1);
    const saved = saveAfterRenames(next, others.length === 0 ? added : undefined);
    void saved.then((result) => {
      // A later pick has this one's choices too.
      if (turn === sends.current) setSent(null);
      sayNotSaved(failed, result);
    });
  };

  const notDone = (choice: string, done: ChoiceAction) =>
    couldnt(changingChoice(choice, owner, done));
  const remove = async (choice: string, fromPages = false) => {
    const result = await choices.remove(definition, choice, { fromPages });
    if ("saved" in result) return sayNotSaved(notDone(choice, "deleted"), result);
    setOpen(false);
    setAsking({ choice: result.choice, pages: result.asks, open: true });
  };

  return (
    <>
      <ValueTip tip={tip} open={open}>
        <button
          ref={button}
          type="button"
          aria-label={`${name}: ${shown === "" ? "Empty" : shown}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={cn(
            "focus-visible:ring-ring flex w-full cursor-pointer items-center gap-1 text-left outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset",
            open && "ring-ring ring-(length:--focus-ring-width) ring-inset",
            className,
          )}
          onKeyDown={ignoreHeldEnter}
          // The picker leaves a press on this button to it.
          onClick={() => (open ? close(false) : setOpen(true))}
        >
          {before}
          {written ??
            picked.map((choice) => (
              <ChoiceChip key={choice} name={choice} definition={definition} />
            ))}
          {sent === null ? after : null}
        </button>
      </ValueTip>
      {open ? (
        <ChoicePicker
          anchor={button}
          definition={definition}
          named={named}
          picked={picked}
          onPick={pick}
          choiceActions={{
            onChange: (choice, change) =>
              void choices
                .change(definition, choice, change)
                .then((result) => sayNotSaved(notDone(choice, "changed"), result)),
            onRename: async (choice, to, left) => {
              const result = await choices.rename(definition, choice, to);
              // Its menu may be gone by now.
              if (left()) sayNotSaved(notDone(choice, "renamed"), result);
              return result;
            },
            onDelete: (choice) => void remove(choice),
          }}
          onClose={close}
        />
      ) : null}
      {asking && owner.kind === "collection" ? (
        <DeleteDialog
          question={
            asking.open
              ? {
                  title: "Delete choice",
                  action: "Delete",
                  text: deleteChoiceText(asking.choice, asking.pages, owner.title),
                  returnFocus: button.current,
                }
              : null
          }
          onConfirm={() => {
            void remove(asking.choice, true);
            closeQuestion();
          }}
          onCancel={closeQuestion}
        />
      ) : null}
    </>
  );
}
