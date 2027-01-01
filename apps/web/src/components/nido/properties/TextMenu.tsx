import type { FieldType, FieldValue, FrontmatterValue } from "@nido/core/fields-contract";
import { Button } from "@nido/ui";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { fieldText } from "../collection/field-text";
import { ignoreHeldEnter } from "../collection/held-enter";
import { couldnt, saving } from "../collection/field-sentences";
import { sayNotSaved } from "../collection/say-not-saved";
import type { SaveResult } from "../collection/use-item-saves";
import { ValueTip } from "../collection/ValueTip";
import { LinkText } from "./LinkText";
import { PropertyInput } from "./PropertyInput";
import { INPUT_MODES, shownText } from "./shown-value";
import { useValueMenu } from "./use-value-menu";
import { ValuePanel, ValuePanelActions } from "./ValuePanel";

type Read = (typed: string) => { value: FrontmatterValue | null } | { problem: string };

/** Text, a number, a link or another value that's typed, in a menu a click opens. */
export function TextMenu({
  label,
  type,
  value,
  startOpen,
  hint,
  tip,
  className,
  textClassName,
  before,
  mark,
  read,
  onSave,
}: {
  label: string;
  type: FieldType | null;
  value: FieldValue;
  startOpen: boolean;
  /** How to correct the saved value, or null. */
  hint: string | null;
  tip: string;
  className: string;
  textClassName: string;
  before: ReactNode;
  /** Marks the saved value when it doesn't fit. */
  mark(content: ReactNode): ReactNode;
  read: Read;
  /** Check the save against `shown`, the value displayed when the menu opened. */
  onSave(value: FrontmatterValue | null, shown: FieldValue): Promise<SaveResult>;
}) {
  const menu = useValueMenu<string, FieldValue>({
    failed: couldnt(saving(label)),
    value,
    startOpen,
  });
  const saved = fieldText(value);
  const text = menu.sent ? menu.sent.value : saved;
  const shown = menu.sent ? text : shownText(value);
  const link = !menu.sent && value.kind === "url" ? value.url : null;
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
          {menu.sent ? (
            <span className={textClassName}>{shown}</span>
          ) : shown === "" ? null : (
            mark(
              <span className={textClassName}>
                {link === null ? shown : <LinkText url={link} />}
              </span>,
            )
          )}
        </button>
      </ValueTip>
      {menu.open ? (
        <TextPanel
          anchor={menu.button}
          leaving={menu.leaving}
          label={label}
          text={text}
          type={type}
          hint={hint}
          link={link}
          read={read}
          onSave={(typed, next) => menu.send(typed, onSave(next, menu.openedWith.current))}
          onClose={menu.close}
        />
      ) : null}
    </>
  );
}

/**
 * Press Enter, choose Save, or click outside to submit the edit. Escape cancels it. Invalid input
 * keeps the menu open with an error until the next click outside. If the page closes before
 * validation, submit the draft or show the validation error in a toast.
 */
function TextPanel({
  anchor,
  leaving,
  label,
  text,
  type,
  hint,
  link,
  read,
  onSave,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>;
  leaving: RefObject<((away: boolean) => void) | null>;
  label: string;
  text: string;
  type: FieldType | null;
  hint: string | null;
  link: string | null;
  read: Read;
  onSave(typed: string, value: FrontmatterValue | null): void;
  onClose(away: boolean): void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [typed, setTyped] = useState(text);
  const [problem, setProblem] = useState<string | null>(null);
  const done = useRef(false);

  const close = (away = false) => {
    done.current = true;
    onClose(away);
  };
  const send = (next: string, away = false) => {
    if (done.current) return;
    if (next === text) return close(away);
    const answer = read(next);
    if ("problem" in answer) return setProblem(answer.problem);
    close(away);
    onSave(next, answer.value);
  };
  const latest = useRef(() => {});
  useLayoutEffect(() => {
    latest.current = () => {
      const answer = done.current || typed === text ? null : read(typed);
      if (answer === null || problem !== null) return;
      if ("value" in answer) onSave(typed, answer.value);
      else sayNotSaved(couldnt(saving(label)), { saved: false, problem: answer.problem });
    };
  });
  useEffect(() => () => latest.current(), []);

  return (
    <ValuePanel
      anchor={anchor}
      leaving={leaving}
      label={label}
      named
      initialFocus={field}
      className="w-72.5 p-2.5"
      onClose={(away) => (problem === null ? send(typed, away) : close(away))}
      onEscape={() => close()}
    >
      <PropertyInput
        label={label}
        value={typed}
        error={problem ?? (typed === text ? hint : null)}
        inputMode={type === null ? undefined : INPUT_MODES[type]}
        inputRef={field}
        className="bg-popover rounded-field px-3"
        onChange={(next) => {
          setTyped(next);
          setProblem(null);
        }}
        onSend={(left) => {
          // Clear and Save take the focus too.
          if (!left) send(typed);
        }}
        onCancel={() => close()}
      />
      <ValuePanelActions onClear={() => send("")} onSave={() => send(typed)}>
        {link === null ? null : (
          <Button asChild variant="link" size="sm">
            <a href={link} target="_blank" rel="noopener noreferrer">
              Open link
            </a>
          </Button>
        )}
      </ValuePanelActions>
    </ValuePanel>
  );
}
