import { fileURLToPath } from "node:url";
import { RequestError } from "@agentclientprotocol/sdk";
import { z } from "zod";
import type { PermissionAnswer } from "./run";
import type { ScriptStep } from "./scripts";
import { SessionSettings } from "./settings";
import { readSavedSession, writeSavedSession, type SavedSession } from "./store";

// What the version 1 and version 2 agents share: their name, their sessions and the question form.

export const agentInfo = { name: "nido-fake-agent", title: "Nido fake agent", version: "0.0.0" };

/** A running turn: its session's folder, and the signal its cancel aborts. */
export type Turn = { cwd: string; signal: AbortSignal; end(): void };

/** A setting sent with a picked-up session, in either version. */
export type InitialSetting = { configId: string; value: string | boolean };

type Session = {
  cwd: string;
  settings: SessionSettings;
  turn?: AbortController;
  saved: SavedSession;
};

/**
 * The sessions of one connection, each with at most one running turn. With a `store` folder, each
 * session is saved there too, and can be picked up again after the program stopped.
 */
export class Sessions {
  readonly #sessions = new Map<string, Session>();

  constructor(readonly store: string | null = null) {}

  open(cwd: string): string {
    const sessionId = crypto.randomUUID();
    const saved = { cwd, model: null, messages: [], pickups: [], closes: 0 };
    this.#sessions.set(sessionId, { cwd, settings: new SessionSettings(), saved });
    this.#save(sessionId, saved);
    return sessionId;
  }

  /**
   * Resumes a saved session in `cwd` and returns its history. When reading a session from
   * disk for the first time, restore the last message's model before applying `settings`.
   * Throws if the store has no record of the session.
   */
  pickUp(
    sessionId: string,
    cwd: string,
    method: SavedSession["pickups"][number]["method"],
    settings: readonly InitialSetting[],
    replayed: boolean,
  ): SavedSession["messages"] {
    const saved = this.store ? readSavedSession(this.store, sessionId) : null;
    if (!saved) throw RequestError.invalidParams({ sessionId }, "Unknown session");
    let session = this.#sessions.get(sessionId);
    if (!session) {
      session = { cwd, settings: new SessionSettings(), saved };
      if (saved.model !== null) session.settings.set("model", saved.model);
    }
    for (const { configId, value } of settings) session.settings.set(configId, value);
    session.cwd = cwd;
    session.saved = {
      ...saved,
      pickups: [...saved.pickups, { method, configOptions: [...settings], replayed }],
    };
    this.#sessions.set(sessionId, session);
    this.#save(sessionId, session.saved);
    return saved.messages;
  }

  /**
   * Inserts a user message. A key the session already has inserts nothing: the answer is the
   * first message's ID, and `known` is true.
   */
  insert(
    sessionId: string,
    text: string,
    key: string | null,
  ): { messageId: string; known: boolean } {
    const session = this.#get(sessionId);
    const first = key === null ? undefined : session.saved.messages.find((m) => m.key === key);
    if (first) return { messageId: first.messageId, known: true };
    const messageId = crypto.randomUUID();
    session.saved = {
      ...session.saved,
      model: session.settings.model,
      messages: [...session.saved.messages, { messageId, key, text }],
    };
    this.#save(sessionId, session.saved);
    return { messageId, known: false };
  }

  #save(sessionId: string, saved: SavedSession) {
    if (this.store) writeSavedSession(this.store, sessionId, saved);
  }

  #get(sessionId: string) {
    const session = this.#sessions.get(sessionId);
    if (!session) throw RequestError.invalidParams({ sessionId }, "Unknown session");
    return session;
  }

  /** The session's model, effort, fast switch and mode. */
  settings(sessionId: string): SessionSettings {
    return this.#get(sessionId).settings;
  }

  startTurn(sessionId: string): Turn {
    const session = this.#get(sessionId);
    if (session.turn) throw RequestError.invalidRequest({ sessionId }, "A turn is already running");
    const turn = new AbortController();
    session.turn = turn;
    return {
      cwd: session.cwd,
      signal: turn.signal,
      end: () => {
        if (session.turn === turn) delete session.turn;
      },
    };
  }

  cancel(sessionId: string) {
    this.#sessions.get(sessionId)?.turn?.abort();
  }

  /**
   * Closes a session: cancels its turn and forgets it, keeping it saved. A turn that hangs keeps
   * hanging, but no longer holds the session. Closing a session it doesn't have does nothing.
   */
  close(sessionId: string) {
    const session = this.#sessions.get(sessionId);
    if (!session) return;
    session.turn?.abort();
    this.#sessions.delete(sessionId);
    this.#save(sessionId, { ...session.saved, closes: session.saved.closes + 1 });
  }
}

/** The text of a prompt's text parts. */
export function promptText(prompt: readonly { type: string; text?: string }[]): string {
  return prompt.map((part) => (part.type === "text" ? (part.text ?? "") : "")).join("");
}

/** The path of the first local file the prompt links, or null. */
export function promptLink(
  prompt: readonly { type: string; uri?: string | null }[],
): string | null {
  const uri = prompt.find((part) => part.type === "resource_link")?.uri;
  return uri?.startsWith("file:") ? fileURLToPath(uri) : null;
}

/** Lists prompt part types and decoded image sizes in bytes, as in "text, resource_link, image/png 70". */
export function promptParts(
  prompt: readonly { type: string; mimeType?: string | null; data?: string }[],
): string {
  return prompt
    .map(({ type, mimeType, data = "" }) =>
      type === "image" ? `${mimeType} ${Buffer.from(data, "base64").length}` : type,
    )
    .join(", ");
}

/** A question as a form with one choice, as Claude Code's `AskUserQuestion` sends it. */
export function questionForm(question: Extract<ScriptStep, { type: "question" }>) {
  return {
    type: "object" as const,
    properties: {
      question_0: {
        type: "string" as const,
        title: question.header,
        oneOf: question.choices.map((choice) => ({ const: choice, title: choice })),
      },
    },
    required: ["question_0"],
  };
}

const AnswerSchema = z.object({
  action: z.literal("accept"),
  content: z.object({ question_0: z.string() }),
});

/** The choice in an answer to `questionForm`, or undefined when declined, cancelled or unreadable. */
export function choiceIn(answer: unknown): string | undefined {
  const parsed = AnswerSchema.safeParse(answer);
  return parsed.success ? parsed.data.content.question_0 : undefined;
}

const SelectedSchema = z.object({
  outcome: z.object({ outcome: z.literal("selected"), optionId: z.string() }),
});

/** The option picked in an answer to a permission request. Anything else counts as cancelled. */
export function permissionAnswer(answer: unknown): PermissionAnswer {
  const parsed = SelectedSchema.safeParse(answer);
  return parsed.success ? { optionId: parsed.data.outcome.optionId } : "cancelled";
}
