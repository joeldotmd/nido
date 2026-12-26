import { Skeleton, UiIcon } from "@nido/ui";
import { useId, useState } from "react";
import type { ChatStatus } from "../client/status-words";
import type { TimelineItem } from "../contract";
import { ReplyText } from "./ReplyText";
import { type ActivityIndicator, StatusLine } from "./StatusLine";
import { type LoadStep, StepBlock, type StepLoadError, StepSheet } from "./StepDetail";
import { StepRow } from "./StepRow";
import { ThinkingRow } from "./ThinkingRow";

const column = "mx-auto flex w-full max-w-[768px] flex-col gap-6 px-5 pt-6 pb-10 max-sm:px-4";
const bubble =
  "bg-muted text-ui-base ml-auto max-w-[82%] rounded-multiline px-4 py-2.5 break-words whitespace-pre-wrap max-sm:max-w-[88%]";
/** A record row's words, before the request's title. */
const recordLabels = { "allow-once": "Allowed once:", deny: "Denied:" } as const;
const recordIcons = { "allow-once": "ui.chats.allowed", deny: "ui.chats.denied" } as const;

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
 * bubble and a few lines of reply in outline, in the same places. While the chat is `working`, a
 * reply that is the last row is still coming in.
 *
 * With `loadStep`, clicking a finished step on desktop toggles its details (`StepBlock`) inside
 * the same list item. Several steps can stay open. On phones, tapping a step opens `StepSheet`
 * at that step. A cross marks a failed step, which stays closed until opened. If loading fails,
 * `stepLoadError` appears in place of the details.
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
}) {
  const ids = useId();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [sheet, setSheet] = useState<{
    turnId: string | null;
    stepId: string | null;
    /** The row that opened it, which has focus again when it closes. */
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
  const shown = items.filter(
    (item) =>
      !(item.kind === "step" && item.status === "denied") &&
      !(item.kind === "thinking" && item.endedAt !== null && item.text === ""),
  );
  return (
    <div className={column}>
      {shown.map((item, index) => {
        if (inRun(item)) {
          // A run of steps is drawn once, at its first row.
          const before = shown[index - 1];
          if (before && inRun(before)) return null;
          const run = shown.slice(index, firstOutsideRun(shown, index));
          return (
            <ul key={item.id} className="border-divider ml-2 flex flex-col border-l pl-3">
              {run.map((step) => {
                if (step.kind === "thinking") return <ThinkingRow key={step.id} item={step} />;
                if (step.kind !== "step") return null;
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
                      <StepBlock
                        id={blockId}
                        step={step}
                        load={loadStep}
                        loadError={stepLoadError}
                      />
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
        if (item.kind === "record") {
          return (
            <p
              key={item.id}
              className={`text-ui-sm text-muted-foreground flex min-h-7.5 min-w-0 items-center gap-2 max-sm:min-h-9 ${item.endedTurn ? "max-sm:flex-wrap max-sm:gap-y-0.5 max-sm:py-1" : ""}`}
            >
              <UiIcon icon={recordIcons[item.answer]} size={16} />
              <span className="text-foreground font-medium whitespace-nowrap">
                {recordLabels[item.answer]}
              </span>
              <span className="min-w-0 truncate font-mono text-[12.5px] max-sm:flex-1 max-sm:basis-0">
                {item.title}
              </span>
              {/* On a phone the note takes its own line, under the title, so the title keeps its room. */}
              {item.endedTurn ? (
                <span className="shrink-0 whitespace-nowrap max-sm:basis-full max-sm:pl-6">
                  <span className="max-sm:hidden">· </span>
                  {agentName(item.turnId)} stopped this reply
                </span>
              ) : null}
            </p>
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
          const streaming = working && index === shown.length - 1;
          return <ReplyText key={item.id} text={item.text} streaming={streaming} />;
        }
        return null;
      })}
      <StatusLine status={status} replied={replied} indicator={indicator} />
      {sheet && loadStep ? (
        <StepSheet
          items={replyWork(shown, sheet.turnId)}
          stepId={sheet.stepId}
          onShow={(stepId) => setSheet({ ...sheet, stepId })}
          onClose={() => setSheet(null)}
          returnFocus={sheet.opener}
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

/** A reply's steps and the notes between them: its text before its last step. */
function replyWork(items: readonly TimelineItem[], turnId: string | null): TimelineItem[] {
  const turn = items.filter((item) => item.turnId === turnId);
  const lastStep = turn.findLastIndex((item) => item.kind === "step");
  return turn.filter(
    (item, index) => item.kind === "step" || (item.kind === "reply-text" && index < lastStep),
  );
}

/** Whether an item is drawn in a run of steps: a step, or a thought. */
function inRun(item: TimelineItem): boolean {
  return item.kind === "step" || item.kind === "thinking";
}

/** The place of the first item after `start` that isn't in a run of steps, or the end. */
function firstOutsideRun(items: readonly TimelineItem[], start: number): number {
  const at = items.findIndex((item, index) => index > start && !inRun(item));
  return at === -1 ? items.length : at;
}
