import { Skeleton, UiIcon } from "@nido/ui";
import { type FocusEvent, useId, useLayoutEffect, useRef, useState } from "react";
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

const column = "mx-auto flex w-full max-w-[768px] flex-col gap-6 px-5 pt-6 pb-10 max-sm:px-4";
const bubble =
  "bg-muted text-ui-base ml-auto max-w-[82%] rounded-multiline px-4 py-2.5 break-words whitespace-pre-wrap max-sm:max-w-[88%]";
/** Step lists and expanded summaries share a left border. */
const runList = "border-divider ml-2 flex flex-col border-l pl-3";

/** Steps and thoughts share a list. */
type RunItem = Extract<TimelineItem, { kind: "step" | "thinking" }>;
/** A row of the chat, or a fold drawn in place of the rows it hides. */
type Part = TimelineItem | ReplyFold;
const inRun = (part: Part | undefined): part is RunItem =>
  part !== undefined && !("whole" in part) && (part.kind === "step" || part.kind === "thinking");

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
 * happened. A thought that ended with no text isn't drawn either. A reply the agent ended with an
 * error gets a quiet row after what arrived: a red warning sign and "Unable to finish this reply
 * with Claude Code:" with the reason: the agent's own words, or for a missing sign-in, Chats' words
 * with the command that signs in. A reason that is already an "Unable to …" sentence, such as why
 * the agent didn't start, shows alone, so the row never says "Unable to" twice. A command or name
 * in backticks shows as code. It wraps onto more lines when it's long. The other rows (other
 * notices and the rest) come with the changes that draw them. While the agent works, the status
 * line (`StatusLine`) ends the chat: "Running tests · 12s". `items` null: still loading, so a
 * bubble and a few lines of reply in outline, in the same places. While the chat is `working`,
 * reply text is still coming in if it's the last row apart from the to-do list.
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
export function ChatView({
  items,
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
}: {
  items: readonly TimelineItem[] | null;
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
  /** The chat's turns, which say when each reply ended. Without them no reply folds. */
  turns?: readonly TurnRecord[];
  /** Whether notes stay visible when steps fold. */
  finishedReplies?: FinishedReplies;
  todoListPlacement?: TodoListPlacement;
  todoListLength?: TodoListLength;
}) {
  const ids = useId();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [openFolds, setOpenFolds] = useState<ReadonlySet<string>>(new Set());
  // Map each hidden item to its summary button so focus can follow it when the reply ends.
  const foldRows = useRef(new Map<string, HTMLButtonElement>());
  const focused = useRef<{ itemId: string; element: Element } | null>(null);
  // Move focus only if folding removed the focused element and nothing else took focus.
  useLayoutEffect(() => {
    const was = focused.current;
    if (!was || was.element.isConnected) return;
    focused.current = null;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    foldRows.current.get(was.itemId)?.focus();
  });
  const [sheet, setSheet] = useState<{
    turnId: string | null;
    stepId: string | null;
    /** Return focus here on close if the button is still in the chat. */
    opener: HTMLButtonElement;
  } | null>(null);
  if (items === null) {
    return (
      <div role="status" aria-label="Loading chat" className={column}>
        <Skeleton className={`${bubble} h-11 w-[60%]`} />
        <div className="flex flex-col gap-2">
          {["w-full", "w-full", "w-2/3"].map((width, line) => (
            <Skeleton key={line} className={`h-4 ${width}`} />
          ))}
        </div>
      </div>
    );
  }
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
  // By default, the list appears after the text even while the agent is writing it.
  const newestId = shown.findLast(({ kind }) => kind !== "plan")?.id;
  const folds = turns ? replyFolds(shown, turns, finishedReplies) : [];
  const foldOf = new Map(folds.flatMap((fold) => fold.items.map((item) => [item.id, fold])));
  // Render each summary once, in place of its first item.
  const parts = shown.flatMap((item): Part[] => {
    const fold = foldOf.get(item.id);
    if (!fold) return [item];
    return fold.items[0]?.id === item.id ? [fold] : [];
  });
  // The Summary sheet needs a loader for step details.
  const inSheet = phone && loadStep !== undefined;

  const drawFold = (fold: ReplyFold) => {
    const id = fold.summary.id;
    const unfolded = !inSheet && openFolds.has(id);
    return (
      <div key={id} className="flex min-w-0 flex-col gap-1">
        <SummaryRow
          ref={(row) => {
            if (!row) return;
            for (const item of fold.items) foldRows.current.set(item.id, row);
            return () => {
              for (const item of fold.items) {
                if (foldRows.current.get(item.id) === row) foldRows.current.delete(item.id);
              }
            };
          }}
          words={summaryWords(fold)}
          open={unfolded}
          controls={`${ids}-${id}`}
          opens={inSheet ? "dialog" : "below"}
          onOpen={(row) => {
            if (inSheet) setSheet({ turnId: fold.summary.turnId, stepId: null, opener: row });
            else setOpenFolds((was) => toggled(was, id));
          }}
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
        if (inRun(list[index - 1])) return null;
        const run = list.slice(index, firstOutsideRun(list, index));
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
                else setOpen((was) => toggled(was, step.id));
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
          <p key={item.id} dir="auto" className={bubble}>
            {item.text}
          </p>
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
        return (
          <p
            key={item.id}
            className="text-ui-sm text-muted-foreground flex min-w-0 items-start gap-2 py-1"
          >
            <UiIcon
              icon="ui.status.error"
              size={16}
              className="text-status-error-foreground mt-0.5 shrink-0"
            />
            <span dir="auto" className="min-w-0 break-words">
              {item.text.startsWith("Unable to ") ? null : (
                <>
                  <span className="text-foreground font-medium">
                    Unable to finish this reply with {agentName(item.turnId)}:
                  </span>{" "}
                </>
              )}
              <CodeInText text={item.text} />
            </span>
          </p>
        );
      }
      // A reply's row arrives empty and grows with its text.
      if (item.kind === "reply-text" && item.text !== "") {
        const streaming = working && item.id === newestId;
        return (
          <div key={item.id} className="contents" {...tracksFocus(item.id)}>
            <ReplyText text={item.text} streaming={streaming} />
          </div>
        );
      }
      return null;
    });
  };

  return (
    <div className={column}>
      {draw(parts, false)}
      <StatusLine status={status} replied={replied} indicator={indicator} />
      {sheet && loadStep ? (
        <StepSheet
          items={replyWork(shown, sheet.turnId)}
          stepId={sheet.stepId}
          onShow={(stepId) => setSheet({ ...sheet, stepId })}
          onClose={() => setSheet(null)}
          returnFocus={() => {
            if (sheet.opener.isConnected) return sheet.opener;
            // The opener is gone. Use the first available summary for this reply.
            const rows = replyWork(shown, sheet.turnId).map((item) =>
              foldRows.current.get(item.id),
            );
            return rows.find((row) => row !== undefined) ?? null;
          }}
          load={loadStep}
          loadError={stepLoadError}
        />
      ) : null}
    </div>
  );
}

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

/** `set` with `id` added, or taken out when it was in it. */
function toggled(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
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
function firstOutsideRun(parts: readonly Part[], start: number): number {
  const at = parts.findIndex((part, index) => index > start && !inRun(part));
  return at === -1 ? parts.length : at;
}
