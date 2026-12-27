import type { ChatsThreadPlaces } from "@nido/core";
import { stepLine } from "../../client/step-words";
import {
  ChatsLimits,
  type PendingRequest,
  type RequestAnswer,
  type TimelineItem,
} from "../../contract";
import type {
  AgentEvent,
  AgentStep,
  AgentStepChange,
  PermissionAnswer,
  PermissionRequest,
  PlanEntry,
} from "../acp/driver";
import { rowId } from "../index/records";
import { saveStep } from "../thread-state/steps";
import type { NoticeTone, TranscriptRow } from "../transcript/format";
import { oneLine } from "../transcript/markers";
import type { TranscriptFile } from "../transcript/transcript-file";
import { trimBlankLines } from "../transcript/write";
import type { ChatEvents } from "./events";
import type { EngineAgent, EngineLog } from "./options";

type ReplyRow = Exclude<TranscriptRow, { kind: "message" }>;
type StepItem = Extract<TimelineItem, { kind: "step" }>;
type ThinkingItem = Extract<TimelineItem, { kind: "thinking" }>;

/** A reply row. The chat publishes the message separately when the turn has one. */
type Row =
  | { kind: "reply-text"; text: string }
  | { kind: "step"; stepId: string }
  | Extract<ReplyRow, { kind: "record" | "event" | "notice" | "plan" }>;

/**
 * A step as the agent sent it, and its row. `waiting` counts its open permission requests, and
 * `denied` says the user denied one: the row's status says so, whatever the agent's says. `output`
 * is a command's output so far, when the agent sends it apart from the step's own output.
 */
type Step = {
  item: StepItem;
  agent: AgentStep;
  waiting: number;
  denied: boolean;
  output: string | null;
};

type OpenRequest = {
  request: PermissionRequest;
  resolve(answer: RequestAnswer | "cancelled"): void;
};

const isEnded = (status: AgentStep["status"]) =>
  status === "finished" || status === "failed" || status === "stopped";

const now = () => new Date().toISOString();

/** The row's status: denied, waiting for the user, or the agent's own. */
const rowStatus = ({ agent, waiting, denied }: Step): StepItem["status"] =>
  denied ? "denied" : waiting > 0 && !isEnded(agent.status) ? "waiting" : agent.status;

const asText = (value: unknown): string | null =>
  value === undefined || value === null
    ? null
    : typeof value === "string"
      ? value
      : JSON.stringify(value);

/** A title that fits a step row: one line, cut to the limit, never empty. */
function stepTitle(title: string, fallback: string): string {
  return (oneLine(title) || fallback).slice(0, ChatsLimits.stepTitleChars);
}

/**
 * One turn's reply as it arrives. Each agent event becomes numbered events for the browser, each
 * step's details go to `steps.jsonl`, and at the end of each step the rows before it go to the
 * transcript. Rows get the same IDs the transcript reader gives them: the turn's ID and the row's
 * place. Thinking and the plan aren't transcript rows, so their IDs say what they are.
 */
export class TurnTimeline {
  #rows: Row[] = [];
  /** How many of `#rows` the transcript has. */
  #written = 0;
  /** Where in `#rows` the to-do list is, once the agent has sent one. */
  #planPlace: number | null = null;
  #steps = new Map<string, Step>();
  /** Text that is only blank so far: it gets a row once it holds more. */
  #blankText = "";
  #thinking: { item: ThinkingItem; text: string } | null = null;
  #thoughts = 0;
  #requests = new Map<string, OpenRequest>();
  #saves: Promise<unknown> = Promise.resolve();
  /** Tokens used and the context's size, when the agent reports them. */
  context: { used: number; size: number } | null = null;
  cost: { amount: number; currency: string } | null = null;

  constructor(
    readonly turnId: string,
    private readonly events: ChatEvents,
    private readonly places: ChatsThreadPlaces,
    private readonly file: TranscriptFile,
    private readonly log: EngineLog,
    /** Called when the turn starts or stops waiting for the user. */
    private readonly onWaiting: (waiting: boolean) => void,
    // Match the row IDs a reload gives the reply. A retry has no message in row 0,
    // so its reply starts at 0. Other replies start at 1.
    private readonly firstPlace: 0 | 1 = 1,
  ) {}

  /** The files the agent named in the steps that change files. */
  get agentFiles(): string[] {
    const paths = new Set<string>();
    for (const { agent } of this.#steps.values()) {
      if (agent.kind !== "edit" && agent.kind !== "delete" && agent.kind !== "move") continue;
      for (const { path } of agent.locations) paths.add(path);
    }
    return [...paths].slice(0, ChatsLimits.filesPerTurn);
  }

  onEvent(event: AgentEvent): void {
    if (event.type !== "thinking") this.#endThinking();
    switch (event.type) {
      case "text":
        return this.#text(event.text);
      case "thinking":
        return this.#think(event.text);
      case "step":
        return this.#step(event.step);
      case "step-change":
        return this.#changeStep(event.change);
      case "plan":
        return this.#plan(event.entries);
      case "usage":
        if ([event.used, event.size].every((count) => Number.isInteger(count) && count >= 0)) {
          this.context = { used: event.used, size: event.size };
        }
        if (event.cost && /^[A-Z]{3}$/.test(event.cost.currency) && event.cost.amount >= 0) {
          this.cost = event.cost;
        }
        return;
      default:
        // The chat's title, the session's settings and its background work aren't part of the reply.
        return;
    }
  }

  /**
   * Puts the request in the dock, and waits for the user's answer or for the turn to stop. A
   * request for a step that `allowed` accepts is answered "allow once" at once, without the dock
   * and without a record row, when the agent offers that answer.
   */
  async onPermission(
    request: PermissionRequest,
    signal: AbortSignal,
    agent: Pick<EngineAgent, "answers" | "denyEndsTurn">,
    allowed?: (step: AgentStep) => Promise<boolean>,
  ): Promise<PermissionAnswer> {
    const optionIds = agent.answers;
    this.#endThinking();
    if (request.step) this.#changeStep(request.step);
    const step = request.step && this.#steps.get(request.step.id)?.agent;
    const allowOnce = optionIds["allow-once"];
    if (
      step &&
      allowed &&
      request.options.some(({ id }) => id === allowOnce) &&
      (await allowed(step))
    ) {
      return { optionId: allowOnce };
    }
    const title = stepTitle(
      request.title ?? (request.step && this.#steps.get(request.step.id)?.item.title) ?? "",
      "Permission request",
    );
    const pending: PendingRequest = {
      id: crypto.randomUUID(),
      turnId: this.turnId,
      kind: "permission",
      title,
      text: request.description,
      openedAt: now(),
    };
    const asked = request.step && this.#steps.get(request.step.id);
    const answer = await new Promise<RequestAnswer | "cancelled">((resolve) => {
      if (signal.aborted) return resolve("cancelled");
      if (asked) this.#markStep(asked, { waiting: asked.waiting + 1 });
      this.#requests.set(pending.id, { request, resolve });
      if (this.#requests.size === 1) this.onWaiting(true);
      this.events.publish({ type: "request", request: pending });
      signal.addEventListener("abort", () => resolve("cancelled"), { once: true });
    });
    if (this.#requests.delete(pending.id)) {
      this.events.publish({ type: "request-closed", requestId: pending.id, answer });
      if (this.#requests.size === 0) this.onWaiting(false);
      if (asked) {
        this.#markStep(asked, {
          waiting: asked.waiting - 1,
          denied: asked.denied || answer === "deny",
        });
      }
    }
    if (answer === "cancelled") return "cancelled";
    const endedTurn = answer === "deny" && agent.denyEndsTurn === true;
    this.#addRow({ kind: "record", answer, title, endedTurn });
    this.events.publish({
      type: "item",
      item: {
        id: this.#lastRowId(),
        turnId: this.turnId,
        kind: "record",
        answer,
        title,
        endedTurn,
      },
    });
    return { optionId: optionIds[answer] };
  }

  /**
   * Answers an open request. Throws when there's no such request, or when the agent offered no
   * option for that answer.
   */
  answer(requestId: string, answer: RequestAnswer, optionIds: Record<RequestAnswer, string>): void {
    const open = this.#requests.get(requestId);
    if (!open) throw new Error(`There's no open request ${requestId}.`);
    if (!open.request.options.some(({ id }) => id === optionIds[answer])) {
      throw new Error(`The agent offered no option for "${answer}".`);
    }
    open.resolve(answer);
  }

  /**
   * The reply's rows the transcript doesn't have yet, for the turn's end. Every step the agent never
   * ended is closed as stopped first: after a Stop, an agent may leave a step running for good.
   */
  finish(): ReplyRow[] {
    this.#endThinking();
    for (const step of this.#steps.values()) {
      if (isEnded(step.agent.status)) continue;
      step.agent = { ...step.agent, status: "stopped" };
      step.item = { ...step.item, status: rowStatus(step), endedAt: now() };
      this.#publishStep(step);
    }
    const rows = this.#rows.slice(this.#written).map((row) => this.#replyRow(row));
    this.#written = this.#rows.length;
    return rows;
  }

  /**
   * Adds an event row, such as the hand-off's, and writes it to the transcript. With `written`, the
   * transcript has the row already, from before a restart: it is only counted, so the rows after it
   * keep the IDs the transcript gives them.
   */
  event(text: string, written = false): void {
    this.#endThinking();
    this.#addRow({ kind: "event", text });
    if (written) {
      this.#written = this.#rows.length;
      return;
    }
    this.events.publish({
      type: "item",
      item: { id: this.#lastRowId(), turnId: this.turnId, kind: "event", text },
    });
    this.#writeEndedSteps();
  }

  /**
   * Adds a notice row, such as why the agent ended the reply with an error, in its own words on one
   * line. The turn's end writes it to the transcript. Text with nothing to show adds no row.
   */
  notice(tone: NoticeTone, text: string): void {
    const line = oneLine(text).slice(0, ChatsLimits.textChars);
    if (!line) return;
    this.#endThinking();
    this.#addRow({ kind: "notice", tone, text: line });
    this.events.publish({
      type: "item",
      item: { id: this.#lastRowId(), turnId: this.turnId, kind: "notice", tone, text: line },
    });
  }

  #text(text: string): void {
    const last = this.#rows.at(-1);
    if (last?.kind === "reply-text") {
      last.text += text;
      return this.#appendText(this.#lastRowId(), text);
    }
    this.#blankText += text;
    if (!trimBlankLines(this.#blankText)) return;
    const first = this.#blankText;
    this.#blankText = "";
    this.#addRow({ kind: "reply-text", text: first });
    const id = this.#lastRowId();
    this.events.publish({
      type: "item",
      item: { id, turnId: this.turnId, kind: "reply-text", text: "" },
    });
    this.#appendText(id, first);
  }

  #think(text: string): void {
    if (!this.#thinking) {
      this.#thoughts += 1;
      const item: ThinkingItem = {
        id: `${this.turnId}:thinking-${this.#thoughts}`,
        turnId: this.turnId,
        kind: "thinking",
        text: "",
        startedAt: now(),
        endedAt: null,
      };
      this.#thinking = { item, text: "" };
      this.events.publish({ type: "item", item });
    }
    this.#thinking.text += text;
    this.#appendText(this.#thinking.item.id, text);
  }

  /** Closes the thinking row, and keeps its text with the steps' details. */
  #endThinking(): void {
    const thinking = this.#thinking;
    if (!thinking) return;
    this.#thinking = null;
    const item = { ...thinking.item, text: thinking.text, endedAt: now() };
    this.events.publish({ type: "item", item });
    this.#saveStep({
      id: item.id,
      turnId: this.turnId,
      kind: "think",
      title: "Thinking",
      request: null,
      response: thinking.text,
      locations: [],
      status: "finished",
      startedAt: item.startedAt,
      endedAt: item.endedAt,
    });
  }

  #step(agent: AgentStep): void {
    if (this.#steps.has(agent.id)) return this.#changeStep(agent);
    this.#addRow({ kind: "step", stepId: agent.id });
    const startedAt = now();
    const step: Step = {
      agent,
      waiting: 0,
      denied: false,
      output: null,
      item: {
        id: this.#lastRowId(),
        turnId: this.turnId,
        kind: "step",
        stepKind: agent.kind,
        title: stepTitle(agent.title, agent.kind),
        status: agent.status,
        startedAt,
        endedAt: isEnded(agent.status) ? startedAt : null,
      },
    };
    this.#steps.set(agent.id, step);
    this.#publishStep(step);
  }

  #changeStep({ output, ...change }: AgentStepChange): void {
    if (output) this.#output(change.id, output);
    // Output alone changes nothing on the row.
    if (Object.keys(change).length === 1) return;
    const step = this.#steps.get(change.id);
    if (!step) {
      this.#step({
        title: "",
        kind: "other",
        status: "pending",
        locations: [],
        rawInput: undefined,
        rawOutput: undefined,
        ...change,
      });
      if (output) this.#output(change.id, output);
      return;
    }
    step.agent = { ...step.agent, ...change };
    const ended = isEnded(step.agent.status);
    step.item = {
      ...step.item,
      stepKind: step.agent.kind,
      title: stepTitle(step.agent.title, step.agent.kind),
      status: rowStatus(step),
      endedAt: ended ? (step.item.endedAt ?? now()) : null,
    };
    this.#publishStep(step);
    if (ended) this.#writeEndedSteps();
  }

  /**
   * Save command output with the next step update. Save late output immediately if the step has ended.
   * Ignore output for unknown steps.
   */
  #output(id: string, { text, append }: NonNullable<AgentStepChange["output"]>): void {
    const step = this.#steps.get(id);
    if (!step) return;
    step.output = append ? (step.output ?? "") + text : text;
    if (step.item.endedAt !== null) this.#saveDetails(step);
  }

  /** Counts a request opened or closed on the step, and shows its row's new status. */
  #markStep(step: Step, change: Pick<Step, "waiting"> & Partial<Pick<Step, "denied">>): void {
    Object.assign(step, change);
    step.item = { ...step.item, status: rowStatus(step) };
    this.#publishStep(step);
  }

  #publishStep(step: Step): void {
    this.events.publish({ type: "item", item: step.item });
    this.#saveDetails(step);
  }

  /** Saves the step's details to `steps.jsonl`. A command's output is its response. */
  #saveDetails({ item, agent, output }: Step): void {
    this.#saveStep({
      id: item.id,
      turnId: this.turnId,
      kind: item.stepKind,
      title: item.title,
      request: asText(agent.rawInput),
      response: output ?? asText(agent.rawOutput),
      locations: agent.locations.map(({ path, line }) => ({
        path,
        line: line !== null && line >= 1 ? line : null,
      })),
      // An open request ends with the service, so `steps.jsonl` keeps the agent's status instead.
      status: item.status === "waiting" ? agent.status : item.status,
      startedAt: item.startedAt,
      endedAt: item.endedAt,
    });
  }

  /**
   * Skip blank and canceled steps. The first nonempty list reserves a row. Later updates
   * replace its contents, even if the agent clears the list.
   */
  #plan(entries: PlanEntry[]): void {
    const shown = entries
      .flatMap(({ text, status }) => {
        const line = oneLine(text).slice(0, ChatsLimits.stepTitleChars);
        return line && status !== "cancelled" ? [{ text: line, status }] : [];
      })
      .slice(0, ChatsLimits.windowItems);
    let place = this.#planPlace;
    if (place === null) {
      if (shown.length === 0) return;
      this.#addRow({ kind: "plan", entries: shown });
      place = this.#rows.length - 1;
      this.#planPlace = place;
    } else {
      this.#rows[place] = { kind: "plan", entries: shown };
      if (place < this.#written) this.file.plan(this.turnId, shown);
    }
    this.events.publish({
      type: "item",
      item: {
        id: rowId(this.turnId, place + this.firstPlace),
        turnId: this.turnId,
        kind: "plan",
        entries: shown,
      },
    });
  }

  /**
   * At the end of a step: every row before the first step still running goes to the transcript.
   * Text at the very end may still grow, so it waits for the next row or the turn's end.
   */
  #writeEndedSteps(): void {
    let end = this.#written;
    while (end < this.#rows.length) {
      const row = this.#rows[end];
      if (
        row?.kind === "step" &&
        !isEnded(this.#steps.get(row.stepId)?.agent.status ?? "pending")
      ) {
        break;
      }
      if (row?.kind === "reply-text" && end === this.#rows.length - 1) break;
      end += 1;
    }
    if (end === this.#written) return;
    const rows = this.#rows.slice(this.#written, end).map((row) => this.#replyRow(row));
    this.#written = end;
    // A write that fails is made again with the next one: the file is written whole each time.
    this.file.step(this.turnId, rows).catch(() => {
      this.log({
        event: "chats.engine.transcript_not_written",
        thread: this.events.thread,
        turn: this.turnId,
      });
    });
  }

  #replyRow(row: Row): ReplyRow {
    if (row.kind !== "step") return row;
    const step = this.#steps.get(row.stepId)?.item;
    // The transcript says what the row says: "Read src/price.ts", "Ran bun test".
    return { kind: "step", title: step ? stepLine(step) : "Step" };
  }

  #addRow(row: Row): void {
    if (row.kind !== "reply-text") this.#blankText = "";
    this.#rows.push(row);
  }

  /** The newest reply row's ID in the full turn. */
  #lastRowId(): string {
    return rowId(this.turnId, this.#rows.length - 1 + this.firstPlace);
  }

  #appendText(itemId: string, text: string): void {
    for (let at = 0; at < text.length; at += ChatsLimits.textPieceChars) {
      const append = text.slice(at, at + ChatsLimits.textPieceChars);
      this.events.publish({ type: "text", itemId, append });
    }
  }

  /** Settles once every step detail asked for so far is saved, or failed to save. */
  saved(): Promise<unknown> {
    return this.#saves;
  }

  #saveStep(step: Parameters<typeof saveStep>[1]): void {
    // Saves run in order per file. A failed one leaves the step's details out of `steps.jsonl`.
    this.#saves = saveStep(this.places, step).catch(() => {
      this.log({
        event: "chats.engine.step_not_saved",
        thread: this.events.thread,
        turn: this.turnId,
      });
    });
  }
}
