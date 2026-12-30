import type { FieldType, FieldValue, PageField } from "@nido/core/fields-contract";
import { Checkbox } from "@nido/ui";
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ChoiceCell } from "../collection/ChoiceCell";
import { ChoiceChip } from "../collection/ChoiceChip";
import { canBeEdited, choicesOf, fieldText, typedText } from "../collection/field-text";
import { useItemSaves, type SaveResult } from "../collection/use-item-saves";
import type { PagePlace } from "../collection/use-page-turns";
import type { PropertyOwner } from "../collection/use-property-changes";
import { useTextEdit } from "../collection/use-text-edit";
import { useTypedSave } from "../collection/use-typed-save";
import { CheckboxCell } from "../collection/ValueCell";
import { DateValue } from "./DateValue";
import { Problem } from "./Problem";
import { PROPERTY_KINDS } from "./property-kinds";
import { PropertyInput } from "./PropertyInput";

const LAYOUT =
  "rounded-choice-preview flex min-h-8.5 w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 px-2 py-1.5 leading-5 [overflow-wrap:anywhere] max-sm:min-h-10";
const LIT = "hover:bg-[color-mix(in_oklab,var(--accent)_45%,var(--canvas))]";
const BUTTON = cn(
  LAYOUT,
  LIT,
  "focus-visible:ring-ring cursor-text text-left outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset",
);

const isChoice = (type: FieldType | null) =>
  type === "status" || type === "single-choice" || type === "multi-choice";

/** What a value that doesn't fit its property is marked, or null. */
function misfit({ definition, value }: PageField): string | null {
  if (!definition) return null;
  if (value.kind === "written") return PROPERTY_KINDS[definition.type].misfit;
  const listed = (name: string) => definition.choices.some((choice) => choice.name === name);
  return choicesOf(value).every(listed) ? null : "Not in the list of choices";
}

/** A list or a map that a change here would lose part of. Text can't stand for one with no kind. */
const isNested = ({ definition, value }: PageField) =>
  definition === null
    ? value.kind === "written" && typeof value.written === "object" && value.written !== null
    : !canBeEdited(definition.type, value);

const shownText = (value: FieldValue) =>
  value.kind === "written" &&
  Array.isArray(value.written) &&
  value.written.every((part) => typeof part !== "object")
    ? value.written.join(", ")
    : fieldText(value);

/** A web address as it's shown: without `https://`, and the `/` it may end in. */
const linkText = (url: string) => url.replace(/^https?:\/\//iu, "").replace(/\/$/u, "");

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
  page: PagePlace & { title: string };
  field: PageField;
  /** The page whose file defines the property. */
  owner: PropertyOwner;
  editable: boolean;
  /** Whether its value came too large to show or change (`isTooLarge`). */
  tooLarge: boolean;
  startOpen: boolean;
}) {
  const { name, definition, value } = field;
  const { saveValue } = useItemSaves(page);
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
        This value can't be shown or edited here.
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
        itemTitle={page.title}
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
        item={page}
        definition={definition}
        value={value}
        owner={owner}
        startOpen={startOpen}
        className={BUTTON}
        after={after}
        onSave={(picked) => saveValue(property, picked)}
      />
    );
  }
  if (type === "date") {
    return (
      <DateValue
        label={name}
        itemTitle={page.title}
        value={value}
        startOpen={startOpen}
        className={BUTTON}
        after={after}
        onSave={(day, shown) => saveValue({ ...property, shown }, day)}
      />
    );
  }
  return (
    <TextValue
      label={name}
      itemTitle={page.title}
      type={type}
      value={value}
      startOpen={startOpen}
      after={after}
      {...typed}
    />
  );
}

const INPUT_MODES: Partial<Record<FieldType, HTMLAttributes<HTMLElement>["inputMode"]>> = {
  number: "decimal",
  url: "url",
  email: "email",
  phone: "tel",
};

/** Text, a number, a link or another value that's typed. A link has Open beside it. */
function TextValue({
  label,
  itemTitle,
  type,
  value,
  startOpen,
  after,
  onOpen,
  onSave,
}: {
  label: string;
  itemTitle: string;
  type: FieldType | null;
  value: FieldValue;
  startOpen: boolean;
  after: ReactNode;
  onOpen(): void;
  onSave(typed: string): Promise<SaveResult> | { problem: string };
}) {
  const text = typedText(value);
  const edit = useTextEdit({ text, itemTitle, startOpen, onOpen, onSave });
  if (edit.draft !== null) {
    return (
      <PropertyInput
        label={label}
        value={edit.draft.typed}
        error={edit.problem}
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

/** A link as the app draws one. `opens` makes it work, where a click doesn't change it. */
function LinkText({ url, opens = false }: { url: string; opens?: boolean }) {
  const className = "text-link underline underline-offset-3";
  return opens ? (
    <a href={url} target="_blank" rel="noopener noreferrer" className={className}>
      {linkText(url)}
    </a>
  ) : (
    <span className={className}>{linkText(url)}</span>
  );
}
