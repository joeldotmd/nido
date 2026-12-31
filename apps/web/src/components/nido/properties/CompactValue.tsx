import type { PageField } from "@nido/core/fields-contract";
import { Checkbox, UiIcon } from "@nido/ui";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ChoiceCell } from "../collection/ChoiceCell";
import { ChoiceChip } from "../collection/ChoiceChip";
import { choicesOf } from "../collection/field-text";
import { readFieldText } from "../collection/read-typed";
import { useItemSaves } from "../collection/use-item-saves";
import type { PagePlace } from "../collection/use-page-turns";
import type { PropertyOwner } from "../collection/use-property-changes";
import { UnavailableValue } from "../collection/UnavailableValue";
import { ValueTip } from "../collection/ValueTip";
import { CheckboxMenu } from "./CheckboxMenu";
import { isDateType } from "./date-fields";
import { DateValue } from "./DateValue";
import { LinkText } from "./LinkText";
import { hintFor, PROPERTY_KINDS } from "./property-kinds";
import { isChoice, isNested, misfit, shownText } from "./shown-value";
import { TextMenu } from "./TextMenu";

const LAYOUT =
  "rounded-choice-preview inline-flex min-h-7 w-max max-w-full min-w-0 items-center gap-1.5 px-1.5 py-0.5 leading-5 whitespace-nowrap max-sm:min-h-10";
const BUTTON = cn(
  LAYOUT,
  "hover:bg-[color-mix(in_oklab,var(--accent)_60%,var(--canvas))] focus-visible:ring-ring cursor-pointer text-left outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset",
);
const TEXT = "max-w-64 truncate max-sm:max-w-44";

/**
 * A property in the compact row: its icon and its value, with its name in a tooltip. A checkbox has
 * no icon, as its box is enough. A number, a checkbox and an empty one show their name too, as they
 * say nothing without it. A click opens a menu that changes the value.
 */
export function CompactValue({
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
  /** Whether the response lacks enough information to show or edit this value safely. */
  tooLarge: boolean;
  startOpen: boolean;
}) {
  const { name, definition, value } = field;
  const { saveValue } = useItemSaves(page, { owner });
  const type = definition?.type ?? null;
  const wrong = misfit(field);
  const property = { name, type, shown: value };
  const tip = wrong === null ? name : `${name}: ${wrong}`;
  const icon = (
    <UiIcon
      icon={PROPERTY_KINDS[type ?? "text"].icon}
      size={16}
      className="text-muted-foreground"
    />
  );
  const named = value.kind === "empty" || type === "number";
  const before = (
    <>
      {icon}
      {named ? <span className="text-muted-foreground truncate">{name}</span> : null}
    </>
  );
  const mark = (content: ReactNode) =>
    value.kind === "written" && wrong !== null ? <Misfit>{content}</Misfit> : content;

  if (tooLarge) {
    return (
      <UnavailableValue
        name={name}
        className={LAYOUT}
        before={
          <>
            {icon}
            <span className="sr-only">{name}: </span>
          </>
        }
      />
    );
  }
  if (!editable || isNested(field)) {
    return (
      <ValueTip tip={tip}>
        <span className={LAYOUT}>
          {value.kind === "checkbox" ? null : before}
          {named ? null : <span className="sr-only">{name}: </span>}
          {value.kind === "checkbox" ? (
            <>
              <Checkbox aria-label={name} checked={value.checked} disabled />
              <span aria-hidden="true">{name}</span>
            </>
          ) : isChoice(type) && value.kind !== "written" ? (
            choicesOf(value).map((choice) => (
              <ChoiceChip key={choice} name={choice} definition={definition} />
            ))
          ) : value.kind === "url" ? (
            <LinkText url={value.url} opens />
          ) : (
            mark(<span className={TEXT}>{shownText(value)}</span>)
          )}
        </span>
      </ValueTip>
    );
  }
  if (type === "checkbox" && value.kind !== "written") {
    return (
      <CheckboxMenu
        label={name}
        checked={value.kind === "checkbox" ? value.checked : null}
        tip={tip}
        className={BUTTON}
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
        named
        tip={tip}
        className={BUTTON}
        before={before}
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
        named
        tip={tip}
        className={BUTTON}
        before={before}
        after={null}
        mark={mark}
        onSave={(next, shown) => saveValue({ ...property, shown }, next)}
      />
    );
  }
  return (
    <TextMenu
      label={name}
      type={type}
      value={value}
      startOpen={startOpen}
      hint={wrong === null ? null : hintFor(type)}
      tip={tip}
      className={BUTTON}
      textClassName={TEXT}
      before={before}
      mark={mark}
      read={(typed) => readFieldText(type, typed, value)}
      onSave={(saved, shown) => saveValue({ ...property, shown }, saved)}
    />
  );
}

/** A value that doesn't fit its property. */
function Misfit({ children }: { children: ReactNode }) {
  return (
    <span className="bg-status-warning text-status-warning-foreground rounded-chip inline-flex min-w-0 items-center gap-1 pr-2.5 pl-1.5">
      <UiIcon icon="ui.status.error" size={14} />
      {children}
    </span>
  );
}
