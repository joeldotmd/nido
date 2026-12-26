import type {
  AgentStepChange,
  ConfigOption,
  PlanEntry,
  StepKind,
  StepLocation,
  StepOutput,
  StepStatus,
  TokenUsage,
} from "./driver";

// The ACP values that both drivers map the same way: step kinds and statuses, tool call updates,
// plan statuses, locations, token counts and config options. Version 2 adds a few values and allows ones it doesn't name yet,
// so each lookup takes any string and gives undefined for one it doesn't know.

const stepKinds: Record<string, StepKind> = {
  read: "read",
  edit: "edit",
  delete: "delete",
  move: "move",
  search: "search",
  execute: "execute",
  think: "think",
  fetch: "fetch",
  switch_mode: "switch-mode",
  other: "other",
};

const stepStatuses: Record<string, StepStatus> = {
  pending: "pending",
  in_progress: "running",
  // Version 2: the step waits, such as for a permission answer.
  paused: "pending",
  completed: "finished",
  failed: "failed",
  cancelled: "stopped",
};

const planStatuses: Record<string, PlanEntry["status"]> = {
  pending: "pending",
  in_progress: "in-progress",
  completed: "completed",
  cancelled: "cancelled",
};

function known<Value>(values: Record<string, Value>, key: string): Value | undefined {
  return Object.hasOwn(values, key) ? values[key] : undefined;
}

/** A step's kind. A kind ACP doesn't name yet counts as `other`. */
export function stepKind(kind: string): StepKind {
  return known(stepKinds, kind) ?? "other";
}

/** A step's status, or undefined for one ACP doesn't name yet. */
export function stepStatus(status: string): StepStatus | undefined {
  return known(stepStatuses, status);
}

/** A plan entry's status, or undefined for one ACP doesn't name yet. */
export function planStatus(status: string): PlanEntry["status"] | undefined {
  return known(planStatuses, status);
}

export function locations(list: { path: string; line?: number | null }[]): StepLocation[] {
  return list.map(({ path, line }) => ({ path, line: line ?? null }));
}

/** Terminal output with its line ends as `\n`: a terminal sends `\r\n`. */
export function terminalText(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

const decoder = new TextDecoder();

/** Decode base64 terminal output from version 2 as UTF-8. */
export function terminalBytes(base64: string): string {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return terminalText(decoder.decode(bytes));
}

/**
 * A command's output that a version 1 tool call update carries in Claude Code's `_meta` keys:
 * `terminal_output` has the whole output, `terminal_output_delta` the next part. Undefined when it
 * carries none.
 */
export function metaOutput(
  meta: { [key: string]: unknown } | null | undefined,
): StepOutput | undefined {
  if (!meta) return undefined;
  const dataOf = (key: string) => {
    const value = meta[key];
    if (typeof value !== "object" || value === null || !("data" in value)) return undefined;
    return typeof value.data === "string" ? terminalText(value.data) : undefined;
  };
  const whole = dataOf("terminal_output");
  if (whole !== undefined) return { text: whole, append: false };
  const more = dataOf("terminal_output_delta");
  return more === undefined ? undefined : { text: more, append: true };
}

/** A tool call update as either version sends it. */
type AgentToolCallUpdate = {
  toolCallId: string;
  title?: string | null;
  kind?: string | null;
  status?: string | null;
  locations?: { path: string; line?: number | null }[] | null;
  rawInput?: unknown;
  rawOutput?: unknown;
};

/** A tool call update's changed fields. A field the agent left out or sent as null is left out. */
export function stepChange(update: AgentToolCallUpdate): AgentStepChange {
  const change: AgentStepChange = { id: update.toolCallId };
  if (update.title != null) change.title = update.title;
  if (update.kind != null) change.kind = stepKind(update.kind);
  const status = update.status == null ? undefined : stepStatus(update.status);
  if (status) change.status = status;
  if (update.locations != null) change.locations = locations(update.locations);
  if (update.rawInput !== undefined) change.rawInput = update.rawInput;
  if (update.rawOutput !== undefined) change.rawOutput = update.rawOutput;
  return change;
}

type AgentUsage = {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens?: number | null;
  cachedReadTokens?: number | null;
  cachedWriteTokens?: number | null;
};

/** A turn's token counts. */
export function tokenUsage(usage: AgentUsage): TokenUsage {
  return {
    total: usage.totalTokens,
    input: usage.inputTokens,
    output: usage.outputTokens,
    thought: usage.thoughtTokens ?? null,
    cachedRead: usage.cachedReadTokens ?? null,
    cachedWrite: usage.cachedWriteTokens ?? null,
  };
}

type Choice = { value: string; name: string; description?: string | null };
/** Version 1 names a group by `group`, version 2 by `groupId`. Only its choices are kept. */
type ChoiceGroup = { group?: string; groupId?: string; name: string; options: Choice[] };

/** A config option as either version sends it, with its ID under `id`. */
export type AgentConfigOption = {
  id: string;
  name: string;
  description?: string | null;
  category?: string | null;
} & (
  | { type: "select"; currentValue: string; options: Choice[] | ChoiceGroup[] }
  | { type: "boolean"; currentValue: boolean }
);

/** The agent's config options, with grouped choices listed in order. */
export function configOptions(options: AgentConfigOption[]): ConfigOption[] {
  return options.map((option) => {
    const base = {
      id: option.id,
      name: option.name,
      description: option.description ?? null,
      category: option.category ?? null,
    };
    if (option.type === "boolean") return { ...base, type: "boolean", value: option.currentValue };
    const choices = option.options.flatMap((entry) =>
      "options" in entry ? entry.options : [entry],
    );
    return {
      ...base,
      type: "select",
      value: option.currentValue,
      choices: choices.map(({ value, name, description }) => ({
        value,
        name,
        description: description ?? null,
      })),
    };
  });
}
