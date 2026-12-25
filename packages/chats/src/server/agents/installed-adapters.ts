import { z } from "zod";
import { AgentIdSchema, InstallAskerSchema, TimeSchema, type InstallAsker } from "../../contract";
import { inOrder, readJsonFile, writeTextFile } from "../thread-state/files";
import { exactVersion } from "./supported-agents";

export const installedAdaptersVersion = 1;

const VersionSchema = z.string().max(256).regex(exactVersion);

/** One agent's adapters in the state folder. */
const AgentAdaptersSchema = z.strictObject({
  /** The version Chats runs. */
  current: VersionSchema,
  /** Each version on disk, with when it was installed and who asked, when that was recorded. */
  installed: z
    .array(
      z.strictObject({
        version: VersionSchema,
        installedAt: TimeSchema,
        askedBy: InstallAskerSchema.optional(),
      }),
    )
    .min(1)
    .max(16),
});

/** `agents/agents.json`: the adapters Chats installed, by Chats' agent ID. */
export const InstalledAdaptersSchema = z.strictObject({
  version: z.literal(installedAdaptersVersion),
  agents: z.record(AgentIdSchema, AgentAdaptersSchema),
});
export type InstalledAdapters = z.infer<typeof InstalledAdaptersSchema>;

/** The installed adapters, or none when the file doesn't exist yet. */
export async function readInstalledAdapters(path: string): Promise<InstalledAdapters> {
  return (
    (await readJsonFile(path, InstalledAdaptersSchema, installedAdaptersVersion)) ?? {
      version: installedAdaptersVersion,
      agents: {},
    }
  );
}

/** The version Chats runs for `agentId`, or null when none is installed. */
export async function currentAdapterVersion(path: string, agentId: string): Promise<string | null> {
  return (await currentAdapter(path, agentId))?.version ?? null;
}

/** The version Chats runs for `agentId`, when it was installed and who asked; null when none is. */
export async function currentAdapter(
  path: string,
  agentId: string,
): Promise<{ version: string; installedAt: string | null; askedBy: InstallAsker | null } | null> {
  const { agents } = await readInstalledAdapters(path);
  const adapters = Object.hasOwn(agents, agentId) ? agents[agentId] : undefined;
  if (adapters === undefined) return null;
  const entry = adapters.installed.find(({ version }) => version === adapters.current);
  return {
    version: adapters.current,
    installedAt: entry?.installedAt ?? null,
    askedBy: entry?.askedBy ?? null,
  };
}

/** Records `version` as installed now, asked for by `askedBy`, and as the one Chats runs. */
export function recordInstalledAdapter(
  path: string,
  agentId: string,
  version: string,
  askedBy: InstallAsker,
  now: Date = new Date(),
): Promise<void> {
  return inOrder(path, async () => {
    const file = await readInstalledAdapters(path);
    const earlier = Object.hasOwn(file.agents, agentId) ? file.agents[agentId]?.installed : [];
    const installed = [
      ...(earlier ?? []).filter((entry) => entry.version !== version),
      { version, installedAt: now.toISOString(), askedBy },
    ];
    const checked = InstalledAdaptersSchema.parse({
      ...file,
      agents: { ...file.agents, [agentId]: { current: version, installed } },
    });
    await writeTextFile(path, `${JSON.stringify(checked, null, 2)}\n`);
  });
}
