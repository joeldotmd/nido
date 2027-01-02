import type { FieldType, FieldValue, PageField } from "@nido/core/fields-contract";
import { Checkbox } from "@nido/ui";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ChoiceCell } from "../collection/ChoiceCell";
import { ChoiceChip } from "../collection/ChoiceChip";
import { choicesOf, fieldText } from "../collection/field-text";
import { couldnt, saving } from "../collection/field-sentences";
import { useItemSaves, type SaveResult } from "../collection/use-item-saves";
import type { PagePlace } from "../collection/use-page-turns";
import type { PropertyOwner } from "../collection/use-property-changes";
import { useTextEdit } from "../collection/use-text-edit";
import { useTypedSave } from "../collection/use-typed-save";
import { CheckboxCell } from "../collection/ValueCell";
import { MessageLines } from "../MessageLines";
import { isDateType } from "./date-fields";
import { DateValue } from "./DateValue";
import { LinkText } from "./LinkText";
import { Problem } from "./Problem";
import { hintFor } from "./property-kinds";
import { PropertyInput } from "./PropertyInput";
import { INPUT_MODES, isChoice, isNested, linkText, misfit, shownText } from "./shown-value";

/** A value lines up with the first line of the message beside it. */
const LAYOUT =
  "rounded-choice-preview flex min-h-8.5 w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 px-2 py-1.5 leading-5 [overflow-wrap:anywhere] has-data-problem:content-center has-data-problem:items-baseline max-sm:min-h-10";
const LIT = "hover:bg-[color-mix(in_oklab,var(--accent)_45%,var(--canvas))]";
const BUTTON = cn(
  LAYOUT,
  LIT,
  "focus-visible:ring-ring cursor-text text-left outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset",
);

/**
 * A property's value, changed in its own place by its kind. One that doesn't fit is shown as it's
 * written, with what's wrong. `startOpen` opens its editor at once.
 */
export function PropertyValue({
  page,
  field,
  owner,
  editable,
  tooLarge,
  startOpen,
}: {
  page: PagePlace;
  field: PageField;
  /** The page whose file defines the property. */
  owner: PropertyOwner;
  editable: boolean;
  /** Whether its value came too large to show or change (`isTooLarge`). */
  tooLarge: boolean;
  startOpen: boolean;
}) {
  const { name, definition, value } = field;
  const { saveValue } = useItemSaves(page, { owner });
  const type = definition?.type ?? null;
  const property = { name, type, shown: value };
  const typed = useTypedSave({ name, type, value }, saveValue);
  const wrong = misfit(field);
  const after: ReactNode =
    value.kind === "empty" ? (
      <span className="text-muted-foreground">Empty</span>
    ) : wrong === null ? null : (
      <Problem message={wrong} />
    );

  if (tooLarge) {
    return (
      <div className={cn(LAYOUT, "text-muted-foreground")}>
        <div>
          <MessageLines
            message={"Value unavailable.\nThis value is too large to edit in the app."}
          />
        </div>
      </div>
    );
  }
  if (!editable || isNested(field)) {
    return (
      <div className={LAYOUT}>
        {value.kind === "checkbox" ? (
          <Checkbox aria-label={name} checked={value.checked} disabled />
        ) : isChoice(type) && value.kind !== "written" ? (
          choicesOf(value).map((choice) => (
            <ChoiceChip key={choice} name={choice} definition={definition} />
          ))
        ) : value.kind === "url" ? (
          <LinkText url={value.url} opens />
        ) : (
          shownText(value)
        )}
        {after}
      </div>
    );
  }
  if (type === "checkbox" && value.kind !== "written") {
    return (
      <CheckboxCell
        label={name}
        checked={value.kind === "checkbox" && value.checked}
        className={cn(LAYOUT, LIT)}
        startFocused={startOpen}
        onSave={(checked) => saveValue(property, checked)}
      />
    );
  }
  if (definition && isChoice(type)) {
    return (
      <ChoiceCell
        definition={definition}
        value={value}
        owner={owner}
        startOpen={startOpen}
        className={BUTTON}
        after={after}
        onSave={(picked, added) => saveValue({ ...property, added }, picked)}
      />
    );
  }
  if (isDateType(type)) {
    return (
      <DateValue
        type={type}
        label={name}
        value={value}
        startOpen={startOpen}
        className={BUTTON}
        after={after}
        onSave={(next, shown) => saveValue({ ...property, shown }, next)}
      />
    );
  }
  return (
    <TextValue
      label={name}
      type={type}
      value={value}
      startOpen={startOpen}
      after={after}
      {...typed}
    />
  );
}

/** Text, a number, a link or another value that's typed. A link has Open beside it. */
function TextValue({
  label,
  type,
  value,
  startOpen,
  after,
  onOpen,
  onSave,
}: {
  label: string;
  type: FieldType | null;
  value: FieldValue;
  startOpen: boolean;
  after: ReactNode;
  onOpen(): void;
  onSave(typed: string): Promise<SaveResult> | { problem: string };
}) {
  const text = fieldText(value);
  const edit = useTextEdit({
    text,
    failed: couldnt(saving(label)),
    startOpen,
    onOpen,
    onSave,
  });
  if (edit.draft !== null) {
    const hint = value.kind === "written" && edit.draft.typed === text ? hintFor(type) : null;
    return (
      <PropertyInput
        label={label}
        value={edit.draft.typed}
        error={edit.problem ?? hint}
        inputMode={type === null ? undefined : INPUT_MODES[type]}
        focus={!edit.draft.refused}
        onChange={edit.change}
        onSend={edit.send}
        onCancel={edit.cancel}
      />
    );
  }
  const saved = edit.current === text;
  const shown = saved ? shownText(value) : edit.current;
  const link = saved && value.kind === "url" ? value.url : null;
  return (
    <div className={cn(LAYOUT, LIT, "group/value relative")}>
      <button
        ref={edit.button}
        type="button"
        aria-label={`${label}: ${shown === "" ? "Empty" : shown}`}
        // The whole value is the button, under a link's Open.
        className="after:rounded-choice-preview focus-visible:after:ring-ring min-w-0 cursor-text text-left outline-none after:absolute after:inset-0 focus-visible:after:ring-(length:--focus-ring-width) focus-visible:after:ring-inset"
        onClick={edit.open}
      >
        {link === null ? shown : <LinkText url={link} />}
        {saved && value.kind === "empty" ? after : null}
      </button>
      {saved && value.kind !== "empty" ? after : null}
      {link === null ? null : (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="ring-border bg-canvas text-ui-sm hover:bg-accent focus-visible:ring-ring rounded-choice-preview relative -my-px px-2.25 leading-6 font-medium opacity-0 ring-(length:--control-border-width) outline-none ring-inset group-hover/value:opacity-100 focus-visible:opacity-100 focus-visible:ring-(length:--focus-ring-width) max-sm:opacity-100 [@media(hover:none)]:opacity-100"
        >
          Open<span className="sr-only"> {linkText(link)}</span>
        </a>
      )}
    </div>
  );
}
