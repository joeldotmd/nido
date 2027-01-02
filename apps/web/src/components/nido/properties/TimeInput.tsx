import { Input, useMenuSurface } from "@nido/ui";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from "react";
import { cn } from "@/lib/utils";
import { dateText } from "../collection/field-text";
import { ListAtField } from "../ListAtField";
import { timeInProgress } from "./typed-day";

const STEP = 30;
const TIMES = Array.from({ length: (24 * 60) / STEP }, (_, index) => {
  const pad = (part: number) => String(part).padStart(2, "0");
  const minutes = index * STEP;
  return dateText(`2000-01-01T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`, "time");
});
/** The row at or before a time such as `14:45`. */
const rowOf = (time: string) =>
  Math.floor((Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))) / STEP);

/**
 * A time, typed or picked from a list of half hours that opens with the focus and goes along with
 * what's typed. Enter takes a row only when the arrow keys went to it.
 */
export function TimeInput({
  value,
  onChange,
  onFocus,
  onKeyDown,
  ...props
}: Omit<ComponentProps<typeof Input>, "value" | "onChange"> & {
  value: string;
  onChange(value: string): void;
}) {
  const listId = useId();
  const surface = useMenuSurface();
  const [field, setField] = useState<HTMLElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // The row the arrow keys are at, until something is typed.
  const [moved, setMoved] = useState<number | null>(null);
  const going = timeInProgress(value);
  const active = moved ?? (going === null ? null : rowOf(going));
  // With no time yet, the list opens at the one it is now.
  const at = active ?? new Date().getHours() * (60 / STEP);
  useLayoutEffect(() => {
    const row = list.current?.children[at];
    if (!open || !list.current || !(row instanceof HTMLElement)) return;
    list.current.scrollTop = row.offsetTop - (list.current.clientHeight - row.offsetHeight) / 2;
  }, [open, at]);

  const close = () => {
    setOpen(false);
    setMoved(null);
  };
  const pick = (time: string) => {
    onChange(time);
    close();
  };
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = open && active !== null ? at + (event.key === "ArrowDown" ? 1 : -1) : at;
      setOpen(true);
      setMoved(Math.min(Math.max(next, 0), TIMES.length - 1));
    } else if (event.key === "Escape" && open) {
      // The first one closes only the list.
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Enter" && open && moved !== null) {
      event.preventDefault();
      pick(TIMES[moved] ?? value);
    } else {
      if (event.key === "Enter") close();
      onKeyDown?.(event);
    }
  };
  const times = open ? (
    <div
      {...surface}
      ref={list}
      id={listId}
      role="listbox"
      aria-label="Times"
      className={cn(
        "rounded-menu absolute top-full right-0 z-10 mt-1 max-h-49 w-full min-w-30 overflow-y-auto border-(length:--menu-border-width) border-(--menu-edge) p-(--menu-padding) shadow-(--menu-shadow)",
        surface.className,
      )}
      // The field keeps the focus.
      onMouseDown={(event) => event.preventDefault()}
    >
      {TIMES.map((time, index) => (
        <div
          key={time}
          id={`${listId}-${index}`}
          role="option"
          aria-selected={time === value}
          className={cn(
            "text-menu rounded-menu-item hover:bg-accent flex min-h-9 cursor-default items-center px-3 whitespace-nowrap select-none max-sm:min-h-11",
            index === active && "bg-accent",
            time === value && "font-semibold",
          )}
          onClick={() => pick(time)}
        >
          {time}
        </div>
      ))}
    </div>
  ) : null;
  // A date's popover is glass. On a phone, the date opens in a solid panel instead.
  const area = field?.closest('[data-slot="popover"]')?.parentElement;
  return (
    <div ref={setField} className="relative">
      <Input
        {...props}
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open && active !== null ? `${listId}-${active}` : undefined}
        value={value}
        onChange={({ target }) => {
          setMoved(null);
          setOpen(true);
          onChange(target.value);
        }}
        onFocus={(event) => {
          // Not over the line that says what's wrong with it.
          setOpen(props["aria-invalid"] !== true);
          onFocus?.(event);
        }}
        onClick={() => setOpen(true)}
        onBlur={close}
        onKeyDown={keyDown}
      />
      {field && area ? (
        <ListAtField field={field} area={area}>
          {times}
        </ListAtField>
      ) : (
        times
      )}
    </div>
  );
}
