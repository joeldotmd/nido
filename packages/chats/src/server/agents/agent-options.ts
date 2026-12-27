import { chatsStatePlaces } from "@nido/core";
import { z } from "zod";
import {
  AgentModelSchema,
  ChatsLimits,
  LabelSchema,
  RecentChoiceSchema,
  recentChoices,
  type AgentModel,
  type RecentChoice,
} from "../../contract";
import type { ConfigChoice, ConfigOption } from "../acp/driver";
import { choiceCategories } from "../engine/sessions";
import { inOrder, readJsonFile, writeTextFile } from "../thread-state/files";

// Saving options and recent choices lets Chats list them without starting a session.
// Treat unreadable files as missing so the next save can replace them.

const fileVersion = 1;

const AgentOptionsFileSchema = z.strictObject({
  version: z.literal(fileVersion),
  /** The model the agent uses when a chat starts without a model choice. */
  model: LabelSchema.nullable(),
  models: z.array(AgentModelSchema).max(ChatsLimits.windowItems),
});
export type AgentOptions = Omit<z.infer<typeof AgentOptionsFileSchema>, "version">;

const RecentFileSchema = z.strictObject({
  version: z.literal(fileVersion),
  recent: z.array(RecentChoiceSchema).max(recentChoices),
});

/** A true flag means the agent supplied the default for that setting. */
export type OwnSettings = { model: boolean; effort: boolean };

async function readOptionsFile(path: string): Promise<AgentOptions | null> {
  const file = await readJsonFile(path, AgentOptionsFileSchema, fileVersion).catch(() => null);
  return file && { model: file.model, models: file.models };
}

/** Waits for earlier saves and returns null if the options are missing or unreadable. */
export function readAgentOptions(
  stateFolder: string,
  agentId: string,
): Promise<AgentOptions | null> {
  const path = chatsStatePlaces(stateFolder).agentOptions(agentId);
  return inOrder(path, () => readOptionsFile(path));
}

/**
 * The session reports effort levels only for the current model. Keep previously saved levels
 * for the other models it still offers. Update defaults only where `own` is true.
 * Use `onlyFirst` to preserve an existing list during installation.
 */
export function saveAgentOptions(
  stateFolder: string,
  agentId: string,
  config: readonly ConfigOption[],
  own: OwnSettings,
  { onlyFirst = false } = {},
): Promise<void> {
  const path = chatsStatePlaces(stateFolder).agentOptions(agentId);
  return inOrder(path, async () => {
    const saved = await readOptionsFile(path);
    if (saved && onlyFirst) return;
    const options = mergedOptions(saved, config, own);
    if (options === null || Bun.deepEquals(options, saved)) return;
    await writeTextFile(path, `${JSON.stringify({ version: fileVersion, ...options }, null, 2)}\n`);
  });
}

function mergedOptions(
  saved: AgentOptions | null,
  config: readonly ConfigOption[],
  own: OwnSettings,
): AgentOptions | null {
  const select = (category: string) => {
    const option = config.find((each) => each.category === category);
    return option?.type === "select" ? option : null;
  };
  const model = select(choiceCategories.model);
  if (model === null) return null;
  const effort = select(choiceCategories.effort);
  const models = named(model.choices).map(({ value, name, description }): AgentModel => {
    const earlier = saved?.models.find(({ id }) => id === value);
    const current = value === model.value;
    return {
      id: value,
      name,
      description: description?.slice(0, ChatsLimits.titleChars) ?? null,
      efforts: current
        ? named(effort?.choices ?? []).map((level) => ({ id: level.value, name: level.name }))
        : (earlier?.efforts ?? null),
      defaultEffort:
        current && own.effort ? (effort?.value ?? null) : (earlier?.defaultEffort ?? null),
    };
  });
  const listed = (id: string | null | undefined) =>
    models.some((each) => each.id === id) ? (id ?? null) : null;
  return { model: listed(own.model ? model.value : saved?.model), models };
}

/** Filters out invalid IDs and names before applying the response limit. */
function named(choices: readonly ConfigChoice[]): ConfigChoice[] {
  return choices
    .filter(
      ({ value, name }) =>
        LabelSchema.safeParse(value).success && LabelSchema.safeParse(name).success,
    )
    .slice(0, ChatsLimits.windowItems);
}

/** Returns this Home's recent choices, newest first. */
export function readRecentChoices(stateFolder: string): Promise<RecentChoice[]> {
  const path = chatsStatePlaces(stateFolder).recent;
  return inOrder(path, () => readRecentFile(path));
}

async function readRecentFile(path: string): Promise<RecentChoice[]> {
  const file = await readJsonFile(path, RecentFileSchema, fileVersion).catch(() => null);
  return file?.recent ?? [];
}

/** Moves an existing choice to the front instead of storing it twice. */
export function saveRecentChoice(stateFolder: string, choice: RecentChoice): Promise<void> {
  const path = chatsStatePlaces(stateFolder).recent;
  return inOrder(path, async () => {
    const saved = await readRecentFile(path);
    if (saved[0] && Bun.deepEquals(saved[0], choice)) return;
    const others = saved.filter((each) => !Bun.deepEquals(each, choice));
    const recent = [choice, ...others].slice(0, recentChoices);
    await writeTextFile(path, `${JSON.stringify({ version: fileVersion, recent }, null, 2)}\n`);
  });
}
