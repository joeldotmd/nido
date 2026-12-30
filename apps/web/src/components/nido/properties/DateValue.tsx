import type { FieldValue, FrontmatterValue } from "@nido/core/fields-contract";
import { Button, Calendar, Input, Popover, toast } from "@nido/ui";
import {
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { localDay } from "@/api/collection-queries";
import { cn } from "@/lib/utils";
import { fieldText } from "../collection/field-text";
import { ignoreHeldEnter } from "../collection/held-enter";
import type { SaveResult } from "../collection/use-item-saves";
import { PhonePanel, PhonePanelBody } from "../PhonePanel";
import { useMediaQuery } from "../use-media-query";
import { Problem } from "./Problem";
import { typedDay } from "./typed-day";

const PHONE = "(max-width: 639px)";
const dayText = (day: string) => fieldText({ kind: "date", date: day });

/** A date in words. A click opens a calendar with a field to type it in. */
export function DateValue({
  label,
  itemTitle,
  value,
  startOpen = false,
  className,
  after,
  onSave,
}: {
  label: string;
  itemTitle: string;
  value: FieldValue;
  startOpen?: boolean;
  className: string;
  /** Shown after the saved value, such as what's wrong with it. */
  after: ReactNode;
  /** Check the save against `shown`, the value displayed when the calendar opened. */
  onSave(value: FrontmatterValue | null, shown: FieldValue): Promise<SaveResult>;
}) {
  const [open, setOpen] = useState(startOpen);
  // What was picked, until its save and the read after it are done.
  const [sent, setSent] = useState<{ day: string | null } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** Leaves the open calendar as a click elsewhere does, but for where the focus goes. */
  const leaving = useRef<((away: boolean) => void) | null>(null);
  const startedFrom = useRef(value);
  const saved = value.kind === "date" ? value.date : null;
  const day = sent ? sent.day : saved;
  const shown = sent ? (day === null ? "" : dayText(day)) : fieldText(value);

  const close = (away: boolean) => {
    setOpen(false);
    if (!away) button.current?.focus();
  };
  const save = (next: string | null, away = false) => {
    close(away);
    if (next === day && value.kind !== "written") return;
    const sending = { day: next };
    setSent(sending);
    void onSave(next, startedFrom.current).then((result) => {
      setSent((now) => (now === sending ? null : now));
      if (!result.saved && result.problem !== null) {
        toast.add({
          title: `The change to “${itemTitle}” wasn't saved.`,
          description: result.problem,
        });
      }
    });
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={`${label}: ${shown === "" ? "Empty" : shown}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(className, open && "ring-ring ring-(length:--focus-ring-width) ring-inset")}
        onKeyDown={ignoreHeldEnter}
        onClick={() => {
          // The calendar leaves a press on this button to it.
          if (open) return leaving.current?.(false);
          startedFrom.current = value;
          setOpen(true);
        }}
      >
        {shown}
        {sent ? null : after}
      </button>
      {open ? (
        <DatePicker
          anchor={button}
          leaving={leaving}
          label={label}
          day={day}
          text={shown}
          onPick={save}
          onClose={close}
        />
      ) : null}
    </>
  );
}

/** A day, typed or picked; on a phone, in a panel at the bottom of the screen. */
function DatePicker({
  anchor,
  leaving,
  label,
  day,
  text,
  onPick,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>;
  leaving: RefObject<((away: boolean) => void) | null>;
  label: string;
  day: string | null;
  text: string;
  /** `away` when the focus went elsewhere, so it stays there. */
  onPick(day: string | null, away?: boolean): void;
  onClose(away: boolean): void;
}) {
  const phone = useMediaQuery(PHONE);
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
  const cancelled = useRef(false);
  /** Clicking away saves what was typed, as with text; Escape doesn't. */
  const leave = (away: boolean) => {
    const blank = typed.trim() === "";
    if (cancelled.current || typed === text || (read === null && !blank)) onClose(away);
    else send(away);
  };
  useImperativeHandle(leaving, () => leave);
  const content = (
    <div
      onKeyDownCapture={(event) => {
        cancelled.current = event.key === "Escape";
      }}
    >
      <Input
        ref={field}
        aria-label={label}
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
          send(false);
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
      <div className="border-border mt-1.5 flex justify-between border-t pt-1">
        <Button variant="link" size="sm" onClick={() => onPick(today)}>
          Today
        </Button>
        <Button variant="link" size="sm" onClick={() => onPick(null)}>
          Clear
        </Button>
      </div>
    </div>
  );
  return phone ? (
    <PhonePanel title={label} onClose={leave} initialFocus={field} returnFocus={anchor}>
      <PhonePanelBody className="p-0.5">{content}</PhonePanelBody>
    </PhonePanel>
  ) : (
    <Popover
      anchor={anchor}
      sideOffset={6}
      aria-label={label}
      initialFocus={field}
      className="w-70.5 p-2.5"
      onClose={leave}
    >
      {content}
    </Popover>
  );
}
