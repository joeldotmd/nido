import { UiIcon } from "@nido/ui";
import { memo, type ReactNode, useEffect, useId, useRef, useState } from "react";
import {
  TODO_LIST_SHOWN,
  type TodoEntry,
  type TodoListLength,
  currentEntry,
  todoHeading,
  todoWindow,
} from "../client/todo-list";
import { type ActivityIndicator, ActivityMark } from "./StatusLine";

const card = "bg-card text-card-foreground rounded-card text-ui-base flex flex-col border";
const quietButton =
  "focus-visible:ring-ring rounded-control outline-none focus-visible:ring-(length:--focus-ring-width)";

/** Screen readers announce the status before the step text. */
const stateWords = { completed: "Done", "in-progress": "In progress", pending: "To do" } as const;

/**
 * When the reply ends, both the icon and the accessible label treat unfinished steps as pending.
 */
const shownState = ({ status }: TodoEntry, working: boolean): TodoEntry["status"] =>
  status === "in-progress" && !working ? "pending" : status;

/**
 * The length setting only applies to lists with more than five steps. These lists can
 * show five steps around the current one, all steps, or one expandable line with the current step
 * and the completed count.
 *
 * Above the message box, `foldable` lets the heading collapse the list and limits
 * the height of the steps to leave room for the message box and Stop.
 */
export const TodoList = memo(function TodoList({
  entries,
  length,
  working,
  indicator,
  foldable = false,
}: {
  entries: readonly TodoEntry[];
  length: TodoListLength;
  /** Show the activity indicator on steps in progress only while the reply is active. */
  working: boolean;
  indicator: ActivityIndicator;
  foldable?: boolean;
}) {
  const ids = useId();
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState(false);
  const [folded, setFolded] = useState(false);
  const long = entries.length > TODO_LIST_SHOWN;
  const heading = todoHeading(entries);
  const listId = `${ids}-steps`;

  if (long && length === "one-line") {
    const entry = entries[currentEntry(entries)];
    return (
      <section aria-label="To-do list" className={`${card} ${foldable ? "shadow-nido-card" : ""}`}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          onClick={() => setOpen((was) => !was)}
          className={`${quietButton} hover:bg-accent flex min-h-[calc(var(--control-height)+var(--size-unit)*2)] min-w-0 items-center gap-3 px-3.5 py-2 text-start max-sm:min-h-(--touch-target-size)`}
        >
          {entry ? <StateIcon entry={entry} working={working} indicator={indicator} /> : null}
          <span dir="auto" className="text-foreground min-w-0 flex-1 truncate font-medium">
            {entry?.text}
          </span>
          <DoneCount entries={entries} />
          <FoldChevron up={open} />
        </button>
        {open ? (
          <div className="px-3.5 pb-3">
            <Capped capped={foldable} entries={entries}>
              <Steps id={listId} entries={entries} working={working} indicator={indicator} />
            </Capped>
          </div>
        ) : null}
      </section>
    );
  }

  const windowed = long && length === "around-current" && !showAll;
  const shown = windowed ? todoWindow(entries) : null;
  return (
    <section
      aria-label="To-do list"
      className={`${card} gap-1.5 px-3.5 py-3 ${foldable ? "shadow-nido-card" : ""}`}
    >
      {foldable ? (
        <button
          type="button"
          aria-expanded={!folded}
          aria-controls={folded ? undefined : listId}
          onClick={() => setFolded((was) => !was)}
          className={`${quietButton} text-ui-sm text-muted-foreground hover:text-foreground -mx-1 flex min-h-[calc(var(--control-height-sm)-var(--size-unit))] items-center justify-between gap-2 px-1 text-start`}
        >
          <span>{heading}</span>
          {/* Down folds the list away toward the box, up brings it back. */}
          <FoldChevron up={folded} />
        </button>
      ) : (
        <p className="text-ui-sm text-muted-foreground">{heading}</p>
      )}
      {folded ? null : (
        <>
          {shown && shown.before > 0 ? (
            <p className="text-ui-sm text-muted-foreground ps-8">
              {shown.before} {shown.doneBefore ? "done" : "more"} above
            </p>
          ) : null}
          <Capped capped={foldable} entries={entries}>
            <Steps
              id={listId}
              entries={shown?.shown ?? entries}
              start={shown?.start ?? 0}
              working={working}
              indicator={indicator}
            />
          </Capped>
          {long && length === "around-current" ? (
            <button
              type="button"
              onClick={() => setShowAll((was) => !was)}
              className={`${quietButton} text-ui-sm text-link -mx-1 self-start px-1 py-0.5 hover:underline`}
            >
              {showAll ? "Show fewer steps" : `Show all ${entries.length} steps`}
            </button>
          ) : null}
        </>
      )}
    </section>
  );
});

/**
 * Above the message box, cap the steps at 40% of the viewport height and scroll the
 * current step into view on each update.
 */
function Capped({
  capped,
  entries,
  children,
}: {
  capped: boolean;
  entries: readonly TodoEntry[];
  children: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = scroller.current;
    const current = box?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!box || !current) return;
    if (current.offsetTop < box.scrollTop) box.scrollTop = current.offsetTop;
    const below = current.offsetTop + current.offsetHeight - box.clientHeight;
    if (below > box.scrollTop) box.scrollTop = below;
  }, [entries]);
  if (!capped) return children;
  return (
    // A list taller than its cap scrolls, so it takes focus for the keys that scroll it.
    <div
      ref={scroller}
      tabIndex={0}
      role="group"
      aria-label="Steps"
      className="relative max-h-[40dvh] overflow-y-auto overscroll-contain"
    >
      {children}
    </div>
  );
}

/**
 * Show the current step and completed count above the message box while the list stays in the reply.
 */
export function TodoStrip({
  entries,
  indicator,
}: {
  entries: readonly TodoEntry[];
  indicator: ActivityIndicator;
}) {
  const entry = entries[currentEntry(entries)];
  return (
    <section
      aria-label="Current step"
      className={`${card} shadow-nido-card flex-row items-center gap-3 px-3.5 py-2`}
    >
      {entry ? <StateIcon entry={entry} working indicator={indicator} /> : null}
      <span dir="auto" className="text-foreground min-w-0 flex-1 truncate font-medium">
        {entry?.text}
      </span>
      <DoneCount entries={entries} />
    </section>
  );
}

/** "3 of 7 done", at the end of a one-line list or the strip. */
function DoneCount({ entries }: { entries: readonly TodoEntry[] }) {
  const done = entries.filter(({ status }) => status === "completed").length;
  return (
    <span className="text-muted-foreground shrink-0 tabular-nums">
      {done} of {entries.length} done
    </span>
  );
}

function Steps({
  id,
  entries,
  start = 0,
  working,
  indicator,
}: {
  id: string;
  entries: readonly TodoEntry[];
  /** The first entry's place in the whole list. */
  start?: number;
  working: boolean;
  indicator: ActivityIndicator;
}) {
  return (
    <ol id={id} start={start + 1} className="flex flex-col gap-1">
      {entries.map((entry, place) => (
        <li
          // Updates replace the whole list without providing stable step IDs.
          key={start + place}
          aria-current={shownState(entry, working) === "in-progress" ? "step" : undefined}
          className="flex min-h-[calc(var(--control-height-sm)-var(--size-unit))] min-w-0 items-start gap-3 py-0.5"
        >
          {/* As tall as a line of text, so the icon is centered on the step's first line. */}
          <span className="inline-flex h-lh items-center">
            <StateIcon entry={entry} working={working} indicator={indicator} />
          </span>
          <span
            dir="auto"
            className={`min-w-0 break-words ${entry.status === "completed" ? "text-muted-foreground" : "text-foreground"}`}
          >
            <span className="sr-only">{stateWords[shownState(entry, working)]}: </span>
            {entry.text}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * While the agent works on a step, show the activity indicator from the status line.
 * Completed steps have a check on green. The green background and the default outline
 * for an open step are square in Sharp and round in the other styles.
 */
function StateIcon({
  entry,
  working,
  indicator,
}: {
  entry: TodoEntry;
  working: boolean;
  indicator: ActivityIndicator;
}) {
  if (entry.status === "completed") {
    return (
      <span
        aria-hidden="true"
        className="bg-status-success text-status-success-foreground rounded-round inline-flex size-4 shrink-0 items-center justify-center"
      >
        <UiIcon icon="ui.chats.todo.done" size={11} />
      </span>
    );
  }
  if (shownState(entry, working) === "in-progress") return <ActivityMark indicator={indicator} />;
  return (
    <span
      aria-hidden="true"
      className="nido-todo-open text-muted-foreground inline-flex size-4 shrink-0"
    >
      <UiIcon icon="ui.chats.todo.pending" size={16} />
    </span>
  );
}

/** A chevron that points down, or `up`. */
function FoldChevron({ up }: { up: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`nido-motion-fast text-muted-foreground inline-flex shrink-0 transition-transform ${up ? "rotate-180" : ""}`}
    >
      <UiIcon icon="ui.chats.todo.open" size={15} />
    </span>
  );
}
