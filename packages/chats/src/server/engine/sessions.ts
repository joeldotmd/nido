import type { AgentChoice } from "../../contract";
import type {
  AgentDriver,
  AgentSession,
  ConfigOption,
  InitialConfig,
  SessionModes,
} from "../acp/driver";
import type { AgentSessionState } from "../thread-state/state";

// How a chat picks up its agent's session after the agent stopped: `session/resume`, else
// `session/load` in version 1, else a new session that hasn't seen the chat. A resumed or loaded
// session forgets its model, effort and mode, so they go again on the same call, wherever the
// agent lists the session's options.

/** ACP's names for the categories of the three settings a chat chooses. */
export const choiceCategories = { model: "model", effort: "thought_level", mode: "mode" } as const;

/** Prefer the mode option when the agent also reports a separate list of modes. */
export function modesOf({
  config,
  modes,
}: Pick<AgentSession, "config" | "modes">): SessionModes | null {
  const option = config.find(({ category }) => category === choiceCategories.mode);
  if (option?.type !== "select") return modes;
  return {
    current: option.value,
    available: option.choices.map(({ value, name, description }) => ({
      id: value,
      name,
      description,
    })),
  };
}

/** The model, effort and mode a chat chooses, or a session has, each null when unknown. */
export type SessionChoice = Pick<AgentChoice, "model" | "effort" | "mode">;

/**
 * A session the chat's agent runs, and how it got it. `replayed` says the agent sent the whole
 * history first, which only a version 2 resume asked for it does.
 */
export type OpenedSession = AgentSession & {
  how: "resumed" | "loaded" | "new";
  replayed: boolean;
};

/**
 * Omit unsupported settings because the agent can reject the entire request.
 * When switching models, defer effort until the agent lists the new model's levels.
 */
export function initialConfig(options: ConfigOption[], choice: SessionChoice): InitialConfig[] {
  const model = options.find(({ category }) => category === choiceCategories.model);
  const changesModel = choice.model !== null && choice.model !== model?.value;
  return (Object.keys(choiceCategories) as (keyof SessionChoice)[]).flatMap((key) => {
    if (key === "effort" && changesModel) return [];
    const wanted = choice[key];
    const option = options.find(({ category }) => category === choiceCategories[key]);
    if (wanted === null || option?.type !== "select") return [];
    return option.choices.some(({ value }) => value === wanted)
      ? [{ id: option.id, value: wanted }]
      : [];
  });
}

/** The settings to send with a picked-up session, or none when the agent can't list them. */
async function savedSessionConfig(
  driver: AgentDriver,
  sessionId: string,
  cwd: string,
  choice: SessionChoice,
): Promise<InitialConfig[]> {
  if (!driver.sessions.options) return [];
  try {
    return initialConfig(await driver.sessionOptions(sessionId, cwd), choice);
  } catch {
    return [];
  }
}

/**
 * The chat's saved session picked up again, or a new one when there is none or the agent can't
 * pick it up. With `replay`, a version 2 agent sends the session's history first.
 */
export async function openSession(
  driver: AgentDriver,
  cwd: string,
  saved: AgentSessionState | undefined,
  choice: SessionChoice,
  { replay = false } = {},
): Promise<OpenedSession> {
  if (saved && (driver.sessions.resume || driver.sessions.load)) {
    const { sessionId } = saved;
    const config = await savedSessionConfig(driver, sessionId, cwd, choice);
    const replayed = replay && driver.protocolVersion === 2;
    if (driver.sessions.resume) {
      try {
        const session = await driver.resumeSession(sessionId, cwd, config, { replay: replayed });
        return { ...session, how: "resumed", replayed };
      } catch {
        // A session the agent no longer has, or a replay that broke off: try the next way.
      }
    }
    if (driver.sessions.load) {
      try {
        return {
          ...(await driver.loadSession(sessionId, cwd, config)),
          how: "loaded",
          replayed: false,
        };
      } catch {
        // The agent can't load it either: a new session reads the chat instead.
      }
    }
  }
  return { ...(await driver.newSession(cwd)), how: "new", replayed: false };
}
