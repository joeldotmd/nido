// Mode changes apply immediately. Model and effort changes apply to the next message.
import type {
  AgentChoice,
  AgentModel,
  AgentOptionsAnswer,
  RecentChoice,
  ThreadAnswer,
} from "../contract";
import { isAgentOptionsAnswer, isThreadAnswer } from "../contract/guards";
import type { ChatsHost } from "./host";

export type ModelChoice = Pick<AgentChoice, "model" | "effort">;

const chatPath = (threadId: string) => `/chats/threads/${encodeURIComponent(threadId)}`;

/** Loads the agent's models, effort levels, modes, and recent choices for this chat. */
export function loadChatOptions(
  host: ChatsHost,
  threadId: string,
  signal: AbortSignal,
): Promise<AgentOptionsAnswer> {
  return host.get(`${chatPath(threadId)}/options`, isAgentOptionsAnswer, signal);
}

/** Changes the model and effort starting with the next message. */
export function changeChat(
  host: ChatsHost,
  threadId: string,
  { model, effort }: ModelChoice,
): Promise<ThreadAnswer> {
  return host.patch(chatPath(threadId), { next: { model, effort } }, isThreadAnswer);
}

/**
 * Changes the mode even during a turn. Set `allow` only when the user explicitly
 * approves risky modes for this chat.
 */
export function changeChatMode(
  host: ChatsHost,
  threadId: string,
  mode: string,
  allow: boolean,
): Promise<ThreadAnswer> {
  const next = { mode, ...(allow ? { allowRiskyModes: true } : {}) };
  return host.patch(chatPath(threadId), { next }, isThreadAnswer);
}

/** Falls back to the agent's default model. Returns null if neither model is listed. */
export function currentModel(options: AgentOptionsAnswer, chosen: string | null) {
  const listed = (id: string | null) => options.models.find((model) => model.id === id) ?? null;
  return listed(chosen) ?? listed(options.model);
}

/**
 * The button omits only a trailing "(recommended)", regardless of case.
 * Other text in parentheses may be the only difference between two models.
 */
export function shortModelName(name: string): string {
  return name.replace(/\s+\(recommended\)\s*$/i, "");
}

/** Keeps the effort level only if the new model explicitly lists it. */
export function withModel(choice: ModelChoice, model: AgentModel): ModelChoice {
  const kept = model.efforts?.some(({ id }) => id === choice.effort) ?? false;
  return { model: model.id, effort: kept ? choice.effort : null };
}

/**
 * Show the chosen effort level or fall back to the model's default. Return null to hide the
 * slider if neither is available or the model lists fewer than two levels.
 */
export function currentEffort(model: AgentModel, chosen: string | null): string | null {
  if (model.efforts === null || model.efforts.length < 2) return null;
  const levels = model.efforts.map(({ id }) => id);
  // Some agents list "default" as a level ID without setting `defaultEffort`.
  return [chosen, model.defaultEffort, "default"].find((id) => id && levels.includes(id)) ?? null;
}

export type RecentRow = { choice: RecentChoice; model: string | null; effort: string | null };

/**
 * Use the agent's display names for recent choices. Skip the current choice, agents
 * without loaded options, and models the agent no longer lists.
 */
export function recentRows(
  recent: readonly RecentChoice[],
  current: RecentChoice,
  optionsOf: (agent: string) => AgentOptionsAnswer | null,
): RecentRow[] {
  /** Apply defaults before comparing choices so an explicit default counts as a match. */
  const resolved = ({ agent, model, effort }: RecentChoice) => {
    const options = optionsOf(agent);
    const used = options && currentModel(options, model);
    return JSON.stringify([agent, used?.id, effort ?? used?.defaultEffort ?? null]);
  };
  const now = resolved(current);
  return recent.flatMap((choice) => {
    const options = optionsOf(choice.agent);
    if (options === null || resolved(choice) === now) return [];
    const model = currentModel(options, choice.model);
    if (choice.model !== null && model?.id !== choice.model) return [];
    const effort = model?.efforts?.find(({ id }) => id === choice.effort) ?? null;
    return [{ choice, model: model?.name ?? null, effort: effort?.name ?? null }];
  });
}

export const sameChoice = (a: RecentChoice, b: RecentChoice) =>
  a.agent === b.agent && a.model === b.model && a.effort === b.effort;

/** Resolve defaults before saving or comparing choices. */
export function favoriteChoice(
  { agent, model, effort }: RecentChoice,
  options: AgentOptionsAnswer,
): RecentChoice | null {
  const used = currentModel(options, model);
  if (used === null) return null;
  return {
    agent,
    model: used.id,
    effort: used.efforts === null ? effort : currentEffort(used, effort),
  };
}

export type FavoriteRow = RecentRow & { current: boolean };

/** Keep the original choice for removal even when its defaults match another favorite. */
export function favoriteRows(
  favorites: readonly RecentChoice[],
  current: RecentChoice | null,
  optionsOf: (agent: string) => AgentOptionsAnswer | null,
): FavoriteRow[] {
  const currentOptions = current && optionsOf(current.agent);
  const now = current && currentOptions && favoriteChoice(current, currentOptions);
  return favorites.flatMap((choice) => {
    const options = optionsOf(choice.agent);
    const model = options && currentModel(options, choice.model);
    if (!model || (choice.model !== null && model.id !== choice.model)) return [];
    const level = (id: string | null) => model.efforts?.find((effort) => effort.id === id) ?? null;
    if (choice.effort !== null && model.efforts !== null && level(choice.effort) === null)
      return [];
    const used = favoriteChoice(choice, options) ?? choice;
    return [
      {
        choice,
        model: shortModelName(model.name),
        effort: level(used.effort)?.name ?? null,
        current: now !== null && sameChoice(used, now),
      },
    ];
  });
}
