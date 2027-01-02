import * as React from "react";

import { cn } from "../cn";
import { UiIcon } from "../icons/UiIcon";
import { Button } from "./button";
import { addDays, addMonths, monthWeeks, weekDay } from "./calendar-days";

const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });
  return (day: string) => formatter.format(new Date(day));
};
const monthName = format({ month: "long", year: "numeric" });
const dayName = format({ dateStyle: "full" });
const WEEK_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/**
 * A month of days to pick one from, weeks starting on Monday. Days are written as `2027-01-15`. It
 * shows `value`'s month, else `today`'s, and follows a new value. Arrow keys move by a day or a
 * week, Home and End to the week's ends, and Page Up and Page Down by a month.
 */
function Calendar({
  value,
  month = null,
  today,
  onPick,
  className,
}: {
  value: string | null;
  /** When no date is selected, pass the first day of the month to display. */
  month?: string | null;
  today: string;
  onPick(day: string): void;
  className?: string;
}) {
  // The day the arrow keys are at; its month is the one shown.
  const [at, setAt] = React.useState({ value, month, day: value ?? month ?? today });
  if (at.value !== value || at.month !== month)
    setAt({ value, month, day: value ?? month ?? at.day });
  const { day } = at;
  const go = (to: string) => setAt({ value, month, day: to });

  const grid = React.useRef<HTMLTableElement>(null);
  const takesFocus = React.useRef(false);
  React.useEffect(() => {
    if (!takesFocus.current) return;
    takesFocus.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-day="${day}"]`)?.focus();
  }, [day]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const to = {
      ArrowLeft: addDays(day, -1),
      ArrowRight: addDays(day, 1),
      ArrowUp: addDays(day, -7),
      ArrowDown: addDays(day, 7),
      Home: addDays(day, -weekDay(day)),
      End: addDays(day, 6 - weekDay(day)),
      PageUp: addMonths(day, -1),
      PageDown: addMonths(day, 1),
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    takesFocus.current = true;
    go(to);
  };

  return (
    <div data-slot="calendar" className={className}>
      <div className="flex items-center gap-1 pb-1 pl-2">
        <p aria-live="polite" className="text-ui-base flex-1 font-semibold">
          {monthName(day)}
        </p>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Previous month"
          onClick={() => go(addMonths(day, -1))}
        >
          <UiIcon icon="ui.navigation.back" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Next month"
          onClick={() => go(addMonths(day, 1))}
        >
          <UiIcon icon="ui.navigation.forward" />
        </Button>
      </div>
      <table
        ref={grid}
        role="grid"
        aria-label={monthName(day)}
        className="text-ui-base sm:text-ui-sm w-full table-fixed border-collapse text-center"
        onKeyDown={onKeyDown}
      >
        <thead>
          <tr>
            {WEEK_DAYS.map((name) => (
              <th
                key={name}
                scope="col"
                abbr={name}
                className="text-muted-foreground text-ui-xs py-1 font-medium"
              >
                {name.slice(0, 2)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthWeeks(day).map((week) => (
            <tr key={week[0]}>
              {week.map((each) => (
                <td key={each} role="gridcell" aria-selected={each === value} className="p-px">
                  <button
                    type="button"
                    data-day={each}
                    aria-label={dayName(each)}
                    aria-current={each === today ? "date" : undefined}
                    tabIndex={each === day ? 0 : -1}
                    className={cn(
                      "hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring rounded-icon-button mx-auto flex size-10 items-center justify-center outline-none focus-visible:ring-(length:--focus-ring-width) sm:size-8.5",
                      each.slice(0, 7) !== day.slice(0, 7) && "text-muted-foreground",
                      each === value &&
                        "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground font-semibold",
                    )}
                    onClick={() => onPick(each)}
                  >
                    {Number(each.slice(8))}
                  </button>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export { Calendar };
