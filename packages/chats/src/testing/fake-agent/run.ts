import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FakeTodo, FakeTool, ScriptStep } from "./scripts";

/** A tool call with its ID, and its file as an absolute path in the session's folder. */
export type ToolCall = FakeTool & { id: string };

/** What the client answered to a permission request: the option it picked, or `cancelled`. */
export type PermissionAnswer = { optionId: string } | "cancelled";

/**
 * How a turn ends. `failed` is a turn that fails with a message, and `code`, its ACP error code
 * (-32603 when the script gives none). `leftRunning` lists the tool calls
 * a cancel left running.
 */
export type TurnEnd =
  | { stopReason: "end_turn" }
  | { stopReason: "cancelled"; leftRunning: string[] }
  | { failed: string; code: number };

/** Claude Code's options for a tool call. */
export const toolOptions = [
  { optionId: "allow-once", name: "Yes", kind: "allow_once" },
  {
    optionId: "allow-with-updates",
    name: "Yes, allow all edits during this session",
    kind: "allow_always",
  },
  { optionId: "reject", name: "No", kind: "reject_once" },
] as const;

/** Claude Code's options for a plan. `reject` ends the turn. */
export const planOptions = [
  { optionId: "exit-plan-default", name: "Yes, manually approve edits", kind: "allow_once" },
  { optionId: "exit-plan-auto", name: "Yes, and use auto mode", kind: "allow_always" },
  { optionId: "exit-plan-bypass", name: "Yes, and bypass permissions", kind: "allow_always" },
  { optionId: "reject", name: "No, keep planning", kind: "reject_once" },
] as const;

/** The plan's tool call, as Claude Code sends it before asking. */
function planTool(entries: readonly string[]): FakeTool {
  const plan = entries.map((entry) => `- ${entry}`).join("\n");
  return {
    name: "ExitPlanMode",
    kind: "switch_mode",
    title: "Approve Plan",
    rawInput: { plan },
    text: plan,
    output: "User has approved your plan.",
  };
}

/**
 * One protocol version's way of sending each step. `v1.ts` and `v2.ts` implement it; the runner
 * decides what happens and in which order.
 */
export type TurnWire = {
  say(text: string, messageId: string): Promise<void>;
  think(text: string, messageId: string): Promise<void>;
  title(title: string): Promise<void>;
  startTool(tool: ToolCall): Promise<void>;
  finishTool(tool: ToolCall, status: "completed" | "failed"): Promise<void>;
  askPermission(
    tool: ToolCall,
    options: typeof toolOptions | typeof planOptions,
  ): Promise<PermissionAnswer>;
  /** Asks a question with a form. Resolves to the choice, or undefined when declined or cancelled. */
  askQuestion(
    question: Extract<ScriptStep, { type: "question" }>,
    toolCallId: string,
  ): Promise<string | undefined>;
  /** Changes the session's mode and tells the client. */
  changeMode(mode: string): Promise<void>;
  /** The agent's to-do list, whole. */
  plan(entries: readonly FakeTodo[]): Promise<void>;
};

export type TurnOptions = {
  steps: readonly ScriptStep[];
  /** The session's folder. A tool's file is shown as an absolute path in it. */
  cwd: string;
  wire: TurnWire;
  /** Aborts when the client cancels the turn. */
  signal: AbortSignal;
  /** The local file the prompt links, if any. */
  link?: string | null;
  /** Prompt part types and image sizes from `promptParts`. */
  parts?: string;
};

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });
}

function crash(stderr: string): Promise<never> {
  return new Promise(() => {
    process.stderr.write(`${stderr}\n`, () => process.exit(1));
  });
}

/** Plays one turn of a script. */
export async function runTurn({
  steps,
  cwd,
  wire,
  signal,
  link = null,
  parts = "",
}: TurnOptions): Promise<TurnEnd> {
  const leftRunning: string[] = [];
  const cancelled = { stopReason: "cancelled", leftRunning } as const;
  const toolCall = (tool: FakeTool): ToolCall => ({
    ...tool,
    id: `toolu_fake_${crypto.randomUUID()}`,
    path: tool.path === undefined ? undefined : path.resolve(cwd, tool.path),
  });
  // A cancel withdraws an open request. The client may answer it with an error then: the turn
  // ends as cancelled all the same. Any error after a cancel counts as that answer, also one with
  // another cause, such as the connection closing.
  async function unlessCancelled<T>(ask: () => Promise<T>, ifCancelled: T): Promise<T> {
    try {
      return await ask();
    } catch (error) {
      if (signal.aborted) return ifCancelled;
      throw error;
    }
  }

  for (const step of steps) {
    if (signal.aborted) return cancelled;
    switch (step.type) {
      case "say": {
        const messageId = crypto.randomUUID();
        for (const chunk of step.chunks) await wire.say(chunk, messageId);
        break;
      }
      case "think":
        await wire.think(step.text, crypto.randomUUID());
        break;
      case "title":
        await wire.title(step.title);
        break;
      case "step": {
        const tool = toolCall(step.tool);
        await wire.startTool(tool);
        await wire.finishTool(tool, "completed");
        break;
      }
      case "ask": {
        const tool = toolCall(step.tool);
        await wire.startTool(tool);
        const answer = await unlessCancelled(
          () => wire.askPermission(tool, toolOptions),
          "cancelled",
        );
        // An answer that arrives after a cancel allows nothing.
        const allowed =
          !signal.aborted && answer !== "cancelled" && answer.optionId.startsWith("allow-");
        await wire.finishTool(tool, allowed ? "completed" : "failed");
        if (signal.aborted) return cancelled;
        if (!allowed)
          await wire.say(
            `The edit was refused, so ${step.tool.path ?? "the file"} is unchanged.\n\n`,
            crypto.randomUUID(),
          );
        break;
      }
      case "read-link": {
        if (link === null) break;
        const tool = toolCall({
          name: "Read",
          kind: "read",
          title: `Read ${link}`,
          rawInput: { file_path: link },
          path: link,
          output: "",
        });
        await wire.startTool(tool);
        const answer = await unlessCancelled(
          () => wire.askPermission(tool, toolOptions),
          "cancelled",
        );
        const allowed =
          !signal.aborted && answer !== "cancelled" && answer.optionId.startsWith("allow-");
        await wire.finishTool(tool, allowed ? "completed" : "failed");
        if (signal.aborted) return cancelled;
        const firstLine = allowed ? (await readFile(link, "utf8")).split("\n")[0] : "Not read.";
        await wire.say(firstLine ?? "", crypto.randomUUID());
        break;
      }
      case "write":
        for (const [name, text] of Object.entries(step.files)) {
          const file = path.resolve(cwd, name);
          await mkdir(path.dirname(file), { recursive: true });
          await writeFile(file, text);
        }
        break;
      case "say-parts":
        await wire.say(parts, crypto.randomUUID());
        break;
      case "question": {
        const id = `toolu_fake_${crypto.randomUUID()}`;
        const choice = await unlessCancelled(() => wire.askQuestion(step, id), undefined);
        if (signal.aborted) return cancelled;
        await wire.say(choice ?? "No answer.", crypto.randomUUID());
        break;
      }
      case "plan": {
        await wire.plan(step.entries.map((text) => ({ text, status: "pending" })));
        const tool = toolCall(planTool(step.entries));
        await wire.startTool(tool);
        const answer = await unlessCancelled(
          () => wire.askPermission(tool, planOptions),
          "cancelled",
        );
        const approved =
          !signal.aborted && answer !== "cancelled" && answer.optionId.startsWith("exit-plan-");
        await wire.finishTool(tool, approved ? "completed" : "failed");
        if (!approved) return cancelled;
        break;
      }
      case "todo":
        await wire.plan(step.entries);
        break;
      case "mode":
        await wire.changeMode(step.mode);
        break;
      case "wait":
        await sleep(step.ms, signal);
        break;
      case "command": {
        const tool = toolCall(step.tool);
        await wire.startTool(tool);
        await sleep(step.ms, signal);
        if (signal.aborted) {
          leftRunning.push(tool.id);
          return cancelled;
        }
        await wire.finishTool(tool, "completed");
        break;
      }
      case "hang":
        return new Promise(() => {});
      case "fail":
        return { failed: step.message, code: step.code ?? -32603 };
      case "cancel":
        return cancelled;
      case "crash":
        return crash(step.stderr);
    }
  }
  return signal.aborted ? cancelled : { stopReason: "end_turn" };
}
