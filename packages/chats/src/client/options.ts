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

/** Maximum number of models shown above More models. */
const topModels = 5;

const isDefaultModel = ({ id, name }: AgentModel) => id === "default" || /^default\b/i.test(name);

/**
 * Ignore text in parentheses, so "Opus 5.6 (1M context)" belongs to family "opus", version 5.6.
 * A number joined to letters, like "4o", isn't a version. An unversioned name is its own family.
 */
function modelFamily(name: string): { family: string; version: number[] } {
  const plain = name
    .replace(/\([^)]*\)/g, " ")
    // Treat four or more digits as a date, as in "opus-4-20250514" or "5-2025-08-07".
    .replace(/(?<![\w.])\d{4,}(?:-\d{2}){0,2}(?![\w.])/g, " ")
    .toLowerCase();
  const found = /(?<![\w.])v?(\d+(?:[.-]\d+)*)(?![\w.])/.exec(plain);
  return {
    family: (found ? plain.replace(found[0], " ") : plain)
      .split(/[\s-]+/)
      .filter(Boolean)
      .join(" "),
    version: found?.[1]?.split(/[.-]/).map(Number) ?? [],
  };
}

function isNewer(a: readonly number[], b: readonly number[]): boolean {
  for (let at = 0; at < Math.max(a.length, b.length); at++) {
    const difference = (a[at] ?? 0) - (b[at] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/**
 * Show the default and the newest model in each family above More models, or the first five
 * if no name has a version. Always include the current model, replacing the last pick if needed.
 * Put the rest under More models. If the agent lists five models or fewer, show them all
 * without a More models row. Keep the agent's order in both groups.
 */
export function splitModels(
  models: readonly AgentModel[],
  current: AgentModel | null,
): { top: AgentModel[]; more: AgentModel[] } {
  if (models.length <= topModels) return { top: [...models], more: [] };
  const others = models.filter((model) => !isDefaultModel(model));
  const newest = new Map<string, { model: AgentModel; version: number[] }>();
  for (const model of others) {
    const { family, version } = modelFamily(model.name);
    const kept = newest.get(family);
    // When versions tie, prefer the name without parentheses even if it comes later.
    const isPlainTwin =
      kept?.model.name.includes("(") &&
      !model.name.includes("(") &&
      !isNewer(kept.version, version);
    if (!kept || isPlainTwin || isNewer(version, kept.version)) {
      newest.set(family, { model, version });
    }
  }
  const hasFamilies = others.some(({ name }) => modelFamily(name).version.length > 0);
  const picked = [
    ...models.filter(isDefaultModel),
    ...(hasFamilies ? [...newest.values()].map(({ model }) => model) : others),
  ].slice(0, topModels);
  if (current && !picked.includes(current)) {
    picked.splice(topModels - 1);
    picked.push(current);
  }
  return {
    top: models.filter((model) => picked.includes(model)),
    more: models.filter((model) => !picked.includes(model)),
  };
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
