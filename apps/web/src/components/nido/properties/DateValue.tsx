import type { FieldValue, FrontmatterValue } from "@nido/core/fields-contract";
import { Button, Calendar, FIELD_ON_GLASS, Input } from "@nido/ui";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { localDay } from "@/api/collection-queries";
import { cn } from "@/lib/utils";
import { couldnt, saving } from "../collection/field-sentences";
import { dateText, typedText } from "../collection/field-text";
import { ignoreHeldEnter } from "../collection/held-enter";
import { sayNotSaved } from "../collection/say-not-saved";
import type { SaveResult } from "../collection/use-item-saves";
import { ValueTip } from "../collection/ValueTip";
import { dateFields, dateValue, readDateFields, shownDates, type DateType } from "./date-fields";
import { Problem } from "./Problem";
import { dayInProgress, nearEnds, typedMoment } from "./typed-day";
import { useValueMenu } from "./use-value-menu";
import { TimeInput } from "./TimeInput";
import { ValuePanel, ValuePanelActions } from "./ValuePanel";

/** Show the formatted value. Open the calendar and input fields on click. */
export function DateValue({
  type,
  label,
  value,
  startOpen = false,
  named = false,
  tip,
  className,
  before,
  after,
  mark = (content) => content,
  failed = couldnt(saving(label)),
  onSave,
}: {
  type: DateType;
  label: string;
  value: FieldValue;
  startOpen?: boolean;
  /** Show the property name above the calendar. */
  named?: boolean;
  tip?: string;
  className: string;
  /** Content before the value, such as the property icon. */
  before?: ReactNode;
  /** Content after the value, such as a validation error. */
  after: ReactNode;
  /** Highlight a saved value that doesn't fit the property type. */
  mark?(content: ReactNode): ReactNode;
  /** What a notice says when it wasn't saved. */
  failed?: string;
  /** Check the save against `shown`, the value displayed when the calendar opened. */
  onSave(value: FrontmatterValue | null, shown: FieldValue): Promise<SaveResult>;
}) {
  const menu = useValueMenu<string | null, FieldValue>({ failed, value, startOpen });
  const current: FieldValue = !menu.sent
    ? value
    : menu.sent.value === null
      ? { kind: "empty" }
      : dateValue(type, menu.sent.value);
  const shown = shownDates(type, current);

  const save = (next: string | null, away = false) => {
    menu.close(away);
    if ((next ?? "") === typedText(current) && current.kind !== "written") return;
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
          type={type}
          anchor={menu.button}
          leaving={menu.leaving}
          label={label}
          named={named}
          value={current}
          onPick={save}
          onLost={(problem) => sayNotSaved(failed, { saved: false, problem })}
          onClose={menu.close}
        />
      ) : null}
    </>
  );
}

/**
 * Picking a single date saves it immediately. For other types, picking a day fills a field. Leaving
 * the editor saves valid changes. The first click outside shows any input error. A second click
 * outside discards the invalid edit.
 */
function DatePicker({
  type,
  anchor,
  leaving,
  label,
  named,
  value,
  onPick,
  onLost,
  onClose,
}: {
  type: DateType;
  anchor: RefObject<HTMLElement | null>;
  leaving: RefObject<((away: boolean) => void) | null>;
  label: string;
  named: boolean;
  value: FieldValue;
  /** Set `away` when focus has moved elsewhere so the picker leaves it there. */
  onPick(value: string | null, away?: boolean): void;
  /** Report invalid input when the page closes. */
  onLost(problem: string): void;
  onClose(away: boolean): void;
}) {
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const initial = useRef<HTMLInputElement | null>(null);
  const errorId = useId();
  // Keep the original value even if the saved value changes during editing.
  const [saved] = useState(value);
  const [{ fields, texts: start }] = useState(() => dateFields(type, value));
  const [texts, setTexts] = useState(start);
  const read = readDateFields(type, texts, saved);
  const problem = "problem" in read ? read : null;
  // Show a correction immediately if the file already contains an invalid value.
  const [refused, setRefused] = useState(value.kind === "written" && problem !== null);
  const [active, setActive] = useState(0);
  const wrong = refused ? problem : null;
  const today = localDay(new Date());
  const changed = texts.some((text, index) => text !== start[index]);
  const [opensAt] = useState(refused && problem ? problem.at : 0);

  const done = useRef(false);
  const close = (away: boolean) => {
    done.current = true;
    onClose(away);
  };
  const pick = (picked: string | null, away = false) => {
    done.current = true;
    onPick(picked, away);
  };
  const send = (away: boolean) => {
    if ("value" in read) return pick(read.value, away);
    if (away) return setRefused(true);
    // Show the error before focusing the time field so the list of times stays closed.
    flushSync(() => setRefused(true));
    inputs.current[read.at]?.focus();
  };
  const leave = (away: boolean) => {
    if (!changed || refused) close(away);
    else send(away);
  };
  const latest = useRef(() => {});
  useLayoutEffect(() => {
    latest.current = () => {
      if (done.current || !changed || refused) return;
      if ("value" in read) pick(read.value, true);
      else onLost(read.problem);
    };
  });
  useEffect(() => () => latest.current(), []);

  const change = (index: number, text: string) => {
    setTexts(texts.map((each, at) => (at === index ? text : each)));
    setRefused(false);
  };
  // For a range, fill the last active field. Otherwise fill the date field.
  const isTimed = fields.length === 4;
  const isEnd = type === "date-range" && active >= fields.length / 2;
  const at = isEnd ? fields.length / 2 : 0;
  const text = texts[at] ?? "";
  const near =
    type === "date-range"
      ? nearEnds(texts[0] ?? "", texts[fields.length / 2] ?? "", today)[isEnd ? 1 : 0]
      : today;
  const going = dayInProgress(text, near);
  const pickDay = (day: string) => {
    if (type === "date") return pick(day);
    const time =
      type === "date-range" && !isTimed ? typedMoment(text, near)?.slice(11, 16) : undefined;
    change(at, dateText(time === undefined ? day : `${day}T${time}`));
    if (at === 0 && texts[1] === "") inputs.current[1]?.focus();
  };

  const input = (index: number, name: string, time = false) => {
    const props = {
      ref: (element: HTMLInputElement | null) => {
        inputs.current[index] = element;
        if (index === opensAt) initial.current = element;
      },
      "aria-label": name,
      "aria-invalid": wrong?.at === index,
      "aria-describedby": wrong?.at === index ? errorId : undefined,
      autoComplete: "off",
      className: FIELD_ON_GLASS,
      value: texts[index] ?? "",
      onFocus: () => setActive(index),
      onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        if (!event.repeat) send(false);
      },
    };
    return time ? (
      <TimeInput {...props} onChange={(next) => change(index, next)} />
    ) : (
      <Input
        {...props}
        placeholder={type === "date" ? "Type a date" : undefined}
        onChange={({ target }) => change(index, target.value)}
      />
    );
  };
  return (
    <ValuePanel
      anchor={anchor}
      leaving={leaving}
      label={label}
      named={named}
      initialFocus={initial}
      className="w-70.5 p-2.5"
      coversAnchor
      onClose={leave}
      onEscape={() => close(false)}
    >
      {fields.length === 0 ? (
        input(0, label)
      ) : (
        <div
          className={cn(
            "grid gap-2",
            type === "date-range" && !isTimed ? "grid-cols-2" : "grid-cols-[3fr_2fr]",
          )}
        >
          {fields.map(({ label: shown, name, time }, index) => (
            <div key={name} className="min-w-0">
              <span aria-hidden="true" className="text-label text-muted-foreground block pb-1">
                {shown}
              </span>
              {input(index, name, time)}
            </div>
          ))}
        </div>
      )}
      {wrong ? (
        <div className="pt-1.5">
          <Problem id={errorId} message={wrong.problem} />
        </div>
      ) : null}
      <Calendar
        value={going && "day" in going ? going.day : null}
        month={going && "month" in going ? going.month : null}
        today={today}
        onPick={pickDay}
        className="pt-2"
      />
      <ValuePanelActions onClear={() => pick(null)} onSave={() => send(false)}>
        <Button variant="link" size="sm" onClick={() => pickDay(today)}>
          Today
        </Button>
      </ValuePanelActions>
    </ValuePanel>
  );
}
