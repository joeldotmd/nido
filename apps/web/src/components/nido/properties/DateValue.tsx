import type { FieldValue, FrontmatterValue } from "@nido/core/fields-contract";
import { Button, Calendar, FIELD_ON_GLASS, Input } from "@nido/ui";
import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { localDay } from "@/api/collection-queries";
import { cn } from "@/lib/utils";
import { fieldText } from "../collection/field-text";
import { ignoreHeldEnter } from "../collection/held-enter";
import type { SaveResult } from "../collection/use-item-saves";
import { ValueTip } from "../collection/ValueTip";
import { Problem } from "./Problem";
import { typedDay } from "./typed-day";
import { useValueMenu } from "./use-value-menu";
import { ValuePanel, ValuePanelActions } from "./ValuePanel";

const dayText = (day: string) => fieldText({ kind: "date", date: day });

/** A date in words. A click opens a calendar with a field to type it in. */
export function DateValue({
  label,
  itemTitle,
  value,
  startOpen = false,
  named = false,
  tip,
  className,
  before,
  after,
  mark = (content) => content,
  onSave,
}: {
  label: string;
  itemTitle: string;
  value: FieldValue;
  startOpen?: boolean;
  /** Puts the property's name on top of the calendar. */
  named?: boolean;
  tip?: string;
  className: string;
  /** Shown before the value, such as its property's icon. */
  before?: ReactNode;
  /** Shown after the saved value, such as what's wrong with it. */
  after: ReactNode;
  /** Marks the saved value when it doesn't fit. */
  mark?(content: ReactNode): ReactNode;
  /** Check the save against `shown`, the value displayed when the calendar opened. */
  onSave(value: FrontmatterValue | null, shown: FieldValue): Promise<SaveResult>;
}) {
  const menu = useValueMenu<string | null, FieldValue>({ itemTitle, value, startOpen });
  const saved = value.kind === "date" ? value.date : null;
  const day = menu.sent ? menu.sent.value : saved;
  const shown = menu.sent ? (day === null ? "" : dayText(day)) : fieldText(value);

  const save = (next: string | null, away = false) => {
    menu.close(away);
    if (next === day && value.kind !== "written") return;
    menu.send(next, onSave(next, menu.openedWith.current));
  };

  return (
    <>
      <ValueTip tip={tip} open={menu.open}>
        <button
          ref={menu.button}
          type="button"
          aria-label={`${label}: ${shown === "" ? "Empty" : shown}`}
          aria-haspopup="dialog"
          aria-expanded={menu.open}
          className={cn(
            className,
            menu.open && "ring-ring ring-(length:--focus-ring-width) ring-inset",
          )}
          onKeyDown={ignoreHeldEnter}
          onClick={menu.toggle}
        >
          {before}
          {menu.sent || shown === "" ? shown : mark(shown)}
          {menu.sent ? null : after}
        </button>
      </ValueTip>
      {menu.open ? (
        <DatePicker
          anchor={menu.button}
          leaving={menu.leaving}
          label={label}
          named={named}
          day={day}
          text={shown}
          onPick={save}
          onClose={menu.close}
        />
      ) : null}
    </>
  );
}

/** A day, typed or picked. */
function DatePicker({
  anchor,
  leaving,
  label,
  named,
  day,
  text,
  onPick,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>;
  leaving: RefObject<((away: boolean) => void) | null>;
  label: string;
  named: boolean;
  day: string | null;
  text: string;
  /** `away` when the focus went elsewhere, so it stays there. */
  onPick(day: string | null, away?: boolean): void;
  onClose(away: boolean): void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const [typed, setTyped] = useState(text);
  const [refused, setRefused] = useState(false);
  const today = localDay(new Date());
  const read = typedDay(typed, today);

  const send = (away: boolean) => {
    if (typed.trim() === "") onPick(null, away);
    else if (read === null) setRefused(true);
    else onPick(read, away);
  };
  /** Clicking away saves what was typed, as with text; Escape doesn't. */
  const leave = (away: boolean) => {
    if (typed === text || (read === null && typed.trim() !== "")) onClose(away);
    else send(away);
  };
  return (
    <ValuePanel
      anchor={anchor}
      leaving={leaving}
      label={label}
      named={named}
      initialFocus={field}
      className="w-70.5 p-2.5"
      onClose={leave}
      onEscape={() => onClose(false)}
    >
      <Input
        ref={field}
        aria-label={label}
        className={FIELD_ON_GLASS}
        aria-invalid={refused}
        aria-describedby={refused ? errorId : undefined}
        placeholder="Type a date"
        autoComplete="off"
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
          setRefused(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (!event.repeat) send(false);
        }}
      />
      {refused ? (
        <div className="pt-1.5">
          <Problem id={errorId} message="Enter a date, such as Jan 6, 2027." />
        </div>
      ) : null}
      <Calendar
        value={read ?? (typed === text ? day : null)}
        today={today}
        onPick={(picked) => onPick(picked)}
        className="pt-2"
      />
      <ValuePanelActions onClear={() => onPick(null)} onSave={() => send(false)}>
        <Button variant="link" size="sm" onClick={() => onPick(today)}>
          Today
        </Button>
      </ValuePanelActions>
    </ValuePanel>
  );
}
