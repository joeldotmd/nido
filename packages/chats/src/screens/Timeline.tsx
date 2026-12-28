import { cn, UiIcon } from "@nido/ui";
import {
  type ComponentProps,
  type FocusEvent,
  Fragment,
  memo,
  type ReactNode,
  type Ref,
  useCallback,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type FinishedReplies,
  type ReplyFold,
  replyFolds,
  summaryWords,
} from "../client/reply-folds";
import type { ChatStatus } from "../client/status-words";
import { type TodoListLength, type TodoListPlacement, placeTodoLists } from "../client/todo-list";
import type { TimelineItem, TurnRecord } from "../contract";
import { RecordRow } from "./RecordRow";
import { ReplyText } from "./ReplyText";
import { type ActivityIndicator, StatusLine } from "./StatusLine";
import { type LoadStep, StepBlock, type StepLoadError, StepSheet } from "./StepDetail";
import { StepRow } from "./StepRow";
import { SummaryRow } from "./SummaryRow";
import { ThinkingRow } from "./ThinkingRow";
import { TodoList } from "./TodoList";

// ChatView shares the column and bubble shape so its loading outline lines up with the chat.
// Keep absolutely positioned screen reader text inside the chat scroller.
// Without `relative`, it can make the whole app scroll and hide the breadcrumbs.
export const timelineColumn =
  "relative mx-auto flex w-full max-w-[768px] flex-col gap-6 px-5 pt-6 pb-10 max-sm:px-4";
export const bubbleShape =
  "text-ui-base ml-auto max-w-[82%] rounded-multiline px-4 py-2.5 break-words whitespace-pre-wrap max-sm:max-w-[88%]";
// Keep this color in sync with ordinary search matches in SourceViewer (`.cm-searchMatch`).
// The highlight fills the whole row, so the darker current match color would leave
// links and quotes below the WCAG AA contrast threshold.
const matchColor = "bg-(--status-warning)";
/** Step lists and expanded summaries share a left border. */
const runList = "border-divider ml-2 flex flex-col border-l pl-3";

export type TurnReply = {
  /** The turn record, including its status and stop reason. */
  turn: TurnRecord;
  /**
   * The agent's original Markdown from loaded reply rows only, without steps.
   * A blank line separates the parts.
   */
  text: string;
  /** Whether this is the chat's last turn. */
  last: boolean;
  /** When false, the first rows may still be missing from `text`. */
  complete: boolean;
};

export type TimelineHandle = {
  /**
   * Open any fold hiding the row and scroll it to the middle of the view.
   * Only loaded messages and reply text have `data-row-id` and can be scrolled to.
   * On a phone, expand in place so the sheet won't cover the control that called `showRow`.
   * Pass `scroll: false` to scroll to a word in a long reply yourself. The fold still opens
   * and the row is in the page after the next draw.
   * With `colored`, the row gets the match color and `aria-current` for screen readers.
   */
  showRow(rowId: string, options?: { colored?: boolean; scroll?: boolean }): void;
  /** Color all matching rows without changing which one is current. */
  colorRows(rowIds: readonly string[]): void;
  /** Clear all match colors and the current row marker without scrolling. */
  clearColor(): void;
};

/** Steps and thoughts share a list. */
type RunItem = Extract<TimelineItem, { kind: "step" | "thinking" }>;
/** A row of the chat, or a fold drawn in place of the rows it hides. */
type Part = TimelineItem | ReplyFold;
const inRun = (part: Part | undefined): part is RunItem =>
  part !== undefined && !("whole" in part) && (part.kind === "step" || part.kind === "thinking");
// Without a message row, one turn's steps can immediately follow another's.
// Keep the lists separate so the first turn's footer fits between them.
const inSameRun = (part: Part | undefined, run: RunItem): part is RunItem =>
  inRun(part) && part.turnId === run.turnId;

export type TimelineProps = {
  items: readonly TimelineItem[];
  /** Whether older rows remain before the loaded items. */
  hasMore?: boolean;
  /** Whether the agent is still answering. */
  working?: boolean;
  /** The name of the agent that answered a turn. */
  agentName: (turnId: string | null) => string;
  /** What the agent is doing, for the status line; null when it isn't working. */
  status?: ChatStatus | null;
  /** What a screen reader hears once the agent is done: "Claude Code replied". */
  replied?: string | null;
  /** What the status line shows before its words. */
  indicator?: ActivityIndicator;
  /** On a phone, a step's details open in a sheet. */
  phone?: boolean;
  loadStep?: LoadStep;
  stepLoadError?: StepLoadError;
  /** The chat's turns, which say when each reply ended. Without them no reply folds and no footer shows. */
  turns?: readonly TurnRecord[];
  /** Whether notes stay visible when steps fold. */
  finishedReplies?: FinishedReplies;
  todoListPlacement?: TodoListPlacement;
  todoListLength?: TodoListLength;
  /**
   * Draw a footer below each turn's last row, outside any fold, even while the turn runs.
   * A turn with no rows gets its footer after the preceding turn.
   */
  turnFooter?: (reply: TurnReply) => ReactNode;
  /** Content above the oldest loaded row in the same scrolling column. */
  start?: ReactNode;
  /** Content after the status line in the same scrolling column. */
  end?: ReactNode;
  /** Lets the caller reveal a row and clear its match color. */
  ref?: Ref<TimelineHandle>;
};

/**
 * A chat's conversation, oldest first, in a 768px column (the whole width on a phone): each of
 * your messages as a soft gray bubble on the right, in the interface font, and the agent's reply
 * under it as Markdown drawn like a Page (`ReplyText`). A message and each of a reply's paragraphs
 * read in the direction of their own text. Each answer to a request is a quiet record row: a
 * shield with a check or a crossed circle, "Allowed once:" or "Denied:", and the request's title in
 * the code font. A deny that also ended the turn says so after it: "· Codex stopped this reply",
 * named by `agentName` from the row's turn; on a phone that note takes its own line under the title.
 * Each run of steps and thoughts is one list, with a thin line on its left, of quiet `StepRow`s and
 * `ThinkingRow`s, in the order they came. A denied step isn't drawn: its record row says what
 * happened. A thought that ended with no text isn't drawn either. If a reply fails, a red warning icon
 * follows any text that arrived. The error row shows the stored reason without adding a prefix.
 * Long reasons wrap, and names or commands in backticks appear as code. The other rows (other
 * notices and the rest) come with the changes that draw them.
 *
 * While the agent works, the status line (`StatusLine`) follows the rows, for example
 * "Running tests · 12s". While the chat is `working`, reply text is still coming in
 * if it's the last row apart from the to-do list.
 *
 * With `loadStep`, clicking a finished step on desktop toggles its details (`StepBlock`) inside
 * the same list item. Several steps can stay open. On phones, tapping a step opens `StepSheet`
 * at that step. A cross marks a failed step, which stays closed until opened. If loading fails,
 * `stepLoadError` appears in place of the details.
 *
 * When a reply with steps ends, `finishedReplies` determines whether one summary includes
 * the notes or each group of steps gets its own summary. The answer, errors, and any denial
 * that stopped the reply stay visible. A summary expands inline unless the phone can show
 * step details, in which case it opens the Summary sheet for the entire reply.
 *
 * The to-do list stays outside the summary of a finished reply. `placeTodoLists` decides
 * where it appears in the reply, and `todoListLength` controls how many steps to show.
 */
export function Timeline({
  items,
  hasMore = false,
  agentName,
  working = false,
  status = null,
  replied = null,
  indicator = "morphing-mark",
  phone = false,
  loadStep,
  stepLoadError = () => null,
  turns,
  finishedReplies = "answer-only",
  todoListPlacement = "in-reply",
  todoListLength = "around-current",
  turnFooter,
  start,
  end,
  ref,
}: TimelineProps) {
  const ids = useId();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [openFolds, setOpenFolds] = useState<ReadonlySet<string>>(new Set());
  // Track folds opened by showRow separately. When phone summaries open the sheet,
  // the timeline ignores openFolds but still needs to reveal these rows in place.
  const [revealedFolds, setRevealedFolds] = useState<ReadonlySet<string>>(new Set());
  const column = useRef<HTMLDivElement>(null);
  // A fresh object makes the scroll effect run again when asked to show the same row.
  const [target, setTarget] = useState<{ rowId: string } | null>(null);
  const [currentRow, setCurrentRow] = useState<string | null>(null);
  const [coloredRows, setColoredRows] = useState<readonly string[]>([]);
  const focused = useRef<{ itemId: string; element: Element } | null>(null);
  useLayoutEffect(() => {
    if (target === null) return;
    column.current
      ?.querySelector(`[data-row-id="${CSS.escape(target.rowId)}"]`)
      ?.scrollIntoView({ block: "center" });
  }, [target]);
  const [sheet, setSheet] = useState<{
    turnId: string | null;
    stepId: string | null;
    /** Return focus here on close if the button is still in the chat. */
    opener: HTMLButtonElement;
  } | null>(null);
  // A denied step never ran, and the record row after it says so. A thought that ended with no
  // text has nothing to open; one that has just begun has no text yet, and says "Thinking".
  const shown = placeTodoLists(
    items.filter(
      (item) =>
        !(item.kind === "step" && item.status === "denied") &&
        !(item.kind === "thinking" && item.endedAt !== null && item.text === ""),
    ),
    turns ?? [],
    todoListPlacement,
  );
  // Only the active reply can show an activity indicator on a step.
  const runningTurn = working
    ? (turns?.find(({ endedAt }) => endedAt === null)?.id ?? shown.at(-1)?.turnId)
    : undefined;
  // Skip waiting messages when choosing where to anchor the reply.
  const runningEnd = shown.findLastIndex(({ turnId }) => turnId === runningTurn);
  const belowReply = new Set(
    runningTurn === undefined || runningEnd === -1
      ? []
      : shown.slice(runningEnd + 1).map(({ id }) => id),
  );
  // By default, the list appears after the text even while the agent is writing it.
  const newestId = shown.findLast(({ kind }) => kind !== "plan")?.id;
  const folds = turns ? replyFolds(shown, turns, finishedReplies) : [];
  const foldOf = new Map(folds.flatMap((fold) => fold.items.map((item) => [item.id, fold])));
  const summaryId = (fold: ReplyFold) => `${ids}-${fold.summary.id}-row`;
  /** Find the summary button to focus when this item folds away. */
  const summaryOf = (itemId: string) => {
    const fold = foldOf.get(itemId);
    return fold ? document.getElementById(summaryId(fold)) : null;
  };
  // If focus moved elsewhere, leave it there.
  useLayoutEffect(() => {
    const was = focused.current;
    if (!was || was.element.isConnected) return;
    focused.current = null;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    summaryOf(was.itemId)?.focus();
  });
  // Render each summary once, in place of its first item.
  const parts = shown.flatMap((item): Part[] => {
    const fold = foldOf.get(item.id);
    if (!fold) return [item];
    return fold.items[0]?.id === item.id ? [fold] : [];
  });
  const replies = turnFooter ? repliesByPlace(shown, parts, turns ?? [], hasMore) : null;
  const footersAfter = (place: number) =>
    (replies?.get(place) ?? []).map((reply) => (
      <Fragment key={`${reply.turn.id}:footer`}>{turnFooter?.(reply)}</Fragment>
    ));

  useImperativeHandle(ref, () => ({
    showRow(rowId, { colored = false, scroll = true } = {}) {
      const fold = foldOf.get(rowId);
      if (fold) setRevealedFolds((was) => new Set(was).add(fold.summary.id));
      setCurrentRow(colored ? rowId : null);
      if (scroll) setTarget({ rowId });
    },
    colorRows: setColoredRows,
    clearColor() {
      setCurrentRow(null);
      setColoredRows([]);
    },
  }));

  const isColored = (rowId: string) => rowId === currentRow || coloredRows.includes(rowId);

  // The Summary sheet needs a loader for step details.
  const inSheet = phone && loadStep !== undefined;

  const isUnfolded = (id: string) => revealedFolds.has(id) || (!inSheet && openFolds.has(id));
  const toggleFold = (row: HTMLButtonElement) => {
    const fold = folds.find((each) => summaryId(each) === row.id);
    if (!fold) return;
    const { id, turnId } = fold.summary;
    const unfolded = isUnfolded(id);
    if (inSheet && !unfolded) {
      setSheet({ turnId, stepId: null, opener: row });
      return;
    }
    setOpenFolds((was) => withMember(was, id, !unfolded));
    setRevealedFolds((was) => withMember(was, id, false));
  };
  const latestToggle = useRef(toggleFold);
  useLayoutEffect(() => {
    latestToggle.current = toggleFold;
  });
  // Reuse the handler so unchanged summaries can skip rendering.
  const onSummary = useCallback((row: HTMLButtonElement) => latestToggle.current(row), []);

  const drawFold = (fold: ReplyFold) => {
    const id = fold.summary.id;
    const unfolded = isUnfolded(id);
    return (
      <div key={id} className="flex min-w-0 flex-col gap-1">
        <SummaryRow
          id={summaryId(fold)}
          {...summaryWords(fold)}
          open={unfolded}
          controls={`${ids}-${id}`}
          opens={inSheet && !unfolded ? "dialog" : "below"}
          onOpen={onSummary}
        />
        {unfolded ? (
          <div id={`${ids}-${id}`} className={`${runList} gap-4`}>
            {draw(fold.items, true)}
          </div>
        ) : null}
      </div>
    );
  };

  /** Nested step lists share the expanded summary’s left border. */
  const draw = (list: readonly Part[], nested: boolean) => {
    // Use the first item’s ID to find the summary for a focused list or note.
    const tracksFocus = (itemId: string) => ({
      onFocus: (event: FocusEvent) => {
        if (!nested) focused.current = { itemId, element: event.target };
      },
      onBlur: (event: FocusEvent) => {
        // Once focus leaves the group, folding it should leave focus alone.
        const to = event.relatedTarget;
        if (to && !event.currentTarget.contains(to)) focused.current = null;
      },
    });
    return list.map((item, index) => {
      if ("whole" in item) return drawFold(item);
      if (inRun(item)) {
        // A run of steps is drawn once, at its first row.
        if (inSameRun(list[index - 1], item)) return null;
        const run = list.slice(index, firstOutsideRun(list, index, item));
        return (
          <ul
            key={item.id}
            className={nested ? "flex flex-col" : runList}
            {...tracksFocus(item.id)}
          >
            {run.map((step) => {
              if (!inRun(step)) return null;
              if (step.kind === "thinking") return <ThinkingRow key={step.id} item={step} />;
              if (!loadStep) return <StepRow key={step.id} step={step} />;
              const blockId = `${ids}-${step.id}`;
              const opened = !phone && open.has(step.id);
              const toggle = (row: HTMLButtonElement) => {
                if (phone) setSheet({ turnId: step.turnId, stepId: step.id, opener: row });
                else setOpen((was) => withMember(was, step.id, !opened));
              };
              return (
                <StepRow
                  key={step.id}
                  step={step}
                  open={opened}
                  onOpen={toggle}
                  controls={blockId}
                  opens={phone ? "dialog" : "below"}
                >
                  {opened ? (
                    <StepBlock id={blockId} step={step} load={loadStep} loadError={stepLoadError} />
                  ) : null}
                </StepRow>
              );
            })}
          </ul>
        );
      }
      if (item.kind === "message") {
        return (
          <MessageBubble
            key={item.id}
            data-row-id={item.id}
            data-below-reply={belowReply.has(item.id) ? "" : undefined}
            text={item.text}
            colored={isColored(item.id)}
            aria-current={item.id === currentRow || undefined}
          />
        );
      }
      if (item.kind === "plan") {
        return (
          <TodoList
            key={item.id}
            entries={item.entries}
            length={todoListLength}
            working={item.turnId === runningTurn}
            indicator={indicator}
          />
        );
      }
      if (item.kind === "record") {
        return (
          <RecordRow
            key={item.id}
            record={item}
            stopped={item.endedTurn ? `${agentName(item.turnId)} stopped this reply` : undefined}
          />
        );
      }
      if (item.kind === "notice" && item.tone === "error") {
        // Like other lines that end a reply, an error sits 8px below its last row.
        // Keep the usual gap when the error follows the message directly.
        const above = list[index - 1];
        const underReply = above && ("whole" in above || above.kind !== "message");
        return (
          <p
            key={item.id}
            className={cn(
              "text-ui-sm text-muted-foreground flex min-w-0 items-start gap-2 py-1",
              underReply && "-mt-4",
            )}
          >
            <UiIcon
              icon="ui.status.error"
              size={16}
              className="text-status-error-foreground mt-0.5 shrink-0"
            />
            <span dir="auto" className="min-w-0 break-words">
              <CodeInText text={item.text} />
            </span>
          </p>
        );
      }
      // A reply's row arrives empty and grows with its text.
      if (item.kind === "reply-text" && item.text !== "") {
        const streaming = working && item.id === newestId;
        // Negative margins offset the highlight padding so the text stays put as the color changes.
        return (
          <div
            key={item.id}
            data-row-id={item.id}
            aria-current={item.id === currentRow || undefined}
            className={
              isColored(item.id)
                ? `${matchColor} rounded-multiline -mx-3 -my-2 min-w-0 px-3 py-2`
                : "min-w-0"
            }
            {...tracksFocus(item.id)}
          >
            <ReplyText text={item.text} streaming={streaming} />
          </div>
        );
      }
      return null;
    });
  };

  return (
    <div ref={column} className={timelineColumn}>
      {start}
      {footersAfter(-1)}
      {draw(parts, false).flatMap((row, index) => [row, ...footersAfter(index)])}
      <StatusLine status={status} replied={replied} indicator={indicator} />
      {end}
      {sheet && loadStep ? (
        <StepSheet
          items={replyWork(shown, sheet.turnId)}
          stepId={sheet.stepId}
          onShow={(stepId) => setSheet({ ...sheet, stepId })}
          onClose={() => setSheet(null)}
          returnFocus={() => {
            if (sheet.opener.isConnected) return sheet.opener;
            // The opener is gone. Use the first available summary for this reply.
            const rows = replyWork(shown, sheet.turnId).map((item) => summaryOf(item.id));
            return rows.find((row) => row !== null) ?? null;
          }}
          load={loadStep}
          loadError={stepLoadError}
        />
      ) : null}
    </div>
  );
}

/**
 * Your message in a soft gray bubble on the right. Other message rows can reuse
 * this bubble to keep the same appearance. The caller's `className` merges last.
 */
export const MessageBubble = memo(function MessageBubble({
  text,
  colored = false,
  className,
  ...props
}: { text: string; colored?: boolean } & Omit<ComponentProps<"p">, "children">) {
  return (
    <p
      dir="auto"
      {...props}
      className={cn(bubbleShape, colored ? matchColor : "bg-muted", className)}
    >
      {text}
    </p>
  );
});

/**
 * `text` with each part in backticks as inline code, without its backticks. A backtick with no
 * partner stays as text, as in Markdown.
 */
function CodeInText({ text }: { text: string }) {
  // Splitting on the backticks puts every quoted part at an odd index. An odd number of backticks
  // leaves an even number of parts: the last backtick opened no code, so its two sides join again.
  const parts = text.split("`");
  if (parts.length % 2 === 0) {
    const last = parts.pop() ?? "";
    parts.push(`${parts.pop() ?? ""}\`${last}`);
  }
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <code key={index} className="nido-inline-code">
        {part}
      </code>
    ) : (
      part
    ),
  );
}

/** A copy of the set with or without the ID. */
function withMember(set: ReadonlySet<string>, id: string, member: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (member) next.add(id);
  else next.delete(id);
  return next;
}

/**
 * Group turns by the index in `parts` after which their footers appear.
 * Index -1 puts the footers before the first row.
 */
function repliesByPlace(
  items: readonly TimelineItem[],
  parts: readonly Part[],
  turns: readonly TurnRecord[],
  hasMore: boolean,
): Map<number, TurnReply[]> {
  const oldest = items.find(({ kind }) => kind !== "plan");
  // Without a message row we can't tell where the oldest reply began. If the whole reply
  // is already here, treating it as incomplete costs just one more load.
  const cutTurn = hasMore && oldest?.kind !== "message" ? oldest?.turnId : undefined;
  const texts = new Map<string | null, string[]>();
  for (const item of items) {
    if (item.kind !== "reply-text" || item.text === "") continue;
    texts.set(item.turnId, [...(texts.get(item.turnId) ?? []), item.text]);
  }
  const lastPlaces = new Map(
    parts.map((part, index) => ["whole" in part ? part.summary.turnId : part.turnId, index]),
  );
  const replies = new Map<number, TurnReply[]>();
  let place = -1;
  for (const turn of turns) {
    place = Math.max(place, lastPlaces.get(turn.id) ?? -1);
    const reply = {
      turn,
      text: (texts.get(turn.id) ?? []).join("\n\n"),
      last: turn === turns.at(-1),
      complete: turn.id !== cutTurn,
    };
    replies.set(place, [...(replies.get(place) ?? []), reply]);
  }
  return replies;
}

/**
 * The phone sheet covers the whole reply, even when notes separate several summaries.
 * Exclude the final answer and any denial that stopped the reply.
 */
function replyWork(items: readonly TimelineItem[], turnId: string | null): TimelineItem[] {
  const turn = items.filter((item) => item.turnId === turnId);
  const lastStep = turn.findLastIndex((item) => item.kind === "step");
  return turn.filter(
    (item, index) =>
      item.kind === "step" ||
      item.kind === "thinking" ||
      (item.kind === "record" && !item.endedTurn) ||
      (item.kind === "reply-text" && index < lastStep),
  );
}

/** The exclusive end of the list of consecutive steps and thoughts. */
function firstOutsideRun(parts: readonly Part[], start: number, run: RunItem): number {
  const at = parts.findIndex((part, index) => index > start && !inSameRun(part, run));
  return at === -1 ? parts.length : at;
}
