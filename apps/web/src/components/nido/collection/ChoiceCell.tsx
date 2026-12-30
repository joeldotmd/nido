import type {
  CollectionItem,
  FieldDefinition,
  FieldValue,
  FrontmatterValue,
} from "@nido/core/fields-contract";
import { toast } from "@nido/ui";
import { useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ChoiceChip } from "./ChoiceChip";
import { ChoicePicker } from "./ChoicePicker";
import { choicesOf, fieldText } from "./field-text";
import { ignoreHeldEnter } from "./held-enter";
import { useChoiceChanges } from "./use-choice-changes";
import type { SaveResult } from "./use-item-saves";
import type { PropertyOwner } from "./use-property-changes";

/** A property's choices as chips. A click opens the picker; what's picked shows while it saves. */
export function ChoiceCell({
  item,
  definition,
  value,
  owner,
  startOpen = false,
  className = "h-full overflow-hidden px-2.5",
  after,
  onSave,
}: {
  item: Pick<CollectionItem, "title">;
  definition: FieldDefinition;
  value: FieldValue;
  owner: PropertyOwner;
  /** Opens the picker at once. */
  startOpen?: boolean;
  className?: string;
  /** Shown after the saved value, such as what's wrong with it. */
  after?: ReactNode;
  onSave(value: FrontmatterValue | null): Promise<SaveResult>;
}) {
  const { name, type } = definition;
  const changeChoice = useChoiceChanges(owner);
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
  const report = (result: SaveResult, title: string) => {
    if (!result.saved && result.problem !== null) toast.add({ title, description: result.problem });
  };
  const pick = (next: string[]) => {
    setSent(next);
    const turn = (sends.current += 1);
    const saving = onSave(type === "multi-choice" && next.length > 0 ? next : (next[0] ?? null));
    void saving.then((result) => {
      // A later pick has this one's choices too.
      if (turn === sends.current) setSent(null);
      report(result, `The change to “${item.title}” wasn't saved.`);
    });
  };

  return (
    <>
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
        {written ??
          picked.map((choice) => <ChoiceChip key={choice} name={choice} definition={definition} />)}
        {sent === null ? after : null}
      </button>
      {open ? (
        <ChoicePicker
          anchor={button}
          definition={definition}
          picked={picked}
          onPick={pick}
          onChangeChoice={(choice, change) =>
            void changeChoice(definition, choice, change).then((result) =>
              report(result, `The change to “${choice}” wasn't saved.`),
            )
          }
          onClose={close}
        />
      ) : null}
    </>
  );
}
