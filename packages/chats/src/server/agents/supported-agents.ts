import { LabelSchema } from "../../contract/basics";
import { oneLine } from "../transcript/markers";
import type { Registry } from "./registry";

/**
 * The agents Chats can install, each with its entry in the ACP Registry. Chats holds no version,
 * hash or package name: the registry's entry says which package and version to install.
 */
export const supportedAgents = [
  {
    /** Chats' ID for the agent. */
    id: "claude-code",
    /** The agent's entry in the ACP Registry. */
    registryId: "claude-acp",
    /** The agent's name as the ACP Registry gives it, shown until Chats has read the registry. */
    name: "Claude Agent",
    /** The name to use in the warning below the message box. */
    shortName: "Claude",
    /** The agent's own program, which its adapter runs. */
    program: "claude",
    /**
     * The variable that names the agent's own settings folder. The start check points it at an
     * empty temporary folder, so it never reads or changes the user's own settings.
     */
    settingsVariable: "CLAUDE_CONFIG_DIR",
  },
] as const;

export type SupportedAgent = (typeof supportedAgents)[number];

/** The adapter the registry lists for a supported agent, checked. */
export type ListedAdapter = {
  agent: SupportedAgent;
  /** The npm package's name. */
  name: string;
  /** One exact version, the entry's own. */
  version: string;
  /** Added to the adapter's command and environment when it starts. */
  args: string[];
  env: Record<string, string>;
};

/** Why a supported agent's registry entry is refused. */
export type EntryRefusal = "not-npm" | "not-plain-name" | "not-exact-version" | "not-entry-version";

export type ListedAdapterResult =
  | { ok: true; adapter: ListedAdapter }
  | { ok: false; kind: "not-supported" }
  | { ok: false; kind: "not-listed" }
  | { ok: false; kind: "entry-refused"; reason: EntryRefusal };

/**
 * The name the ACP Registry gives `agent`, so Chats names each agent as the registry does. The
 * supported list's own name stands in without a registry, an entry, or a name that is more than
 * one short line, since it heads each reply in a chat's transcript.
 */
export function listedAgentName(agent: SupportedAgent, registry: Registry | null): string {
  const name = registry?.agents.find(({ id }) => id === agent.registryId)?.name;
  const fits = name !== undefined && LabelSchema.safeParse(name).success && name === oneLine(name);
  return fits ? name : agent.name;
}

/** The supported agent with Chats' ID `agentId`, or null when Chats doesn't support it. */
export function supportedAgent(agentId: string): SupportedAgent | null {
  return supportedAgents.find((agent) => agent.id === agentId) ?? null;
}

// npm's rules for a package name: lowercase, optionally under one scope, no address or path.
const npmName = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
// One exact version, with an optional pre-release and build part: never a range or a tag.
export const exactVersion =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * The adapter the registry lists for `agentId`. Its `npx` package must be a plain npm name with
 * one exact version, equal to the entry's own `version`, so the registry's own version installs and
 * nothing else.
 */
export function listedAdapter(agentId: string, registry: Registry): ListedAdapterResult {
  const agent = supportedAgent(agentId);
  if (agent === null) return { ok: false, kind: "not-supported" };
  const entry = registry.agents.find(({ id }) => id === agent.registryId);
  if (entry === undefined) return { ok: false, kind: "not-listed" };
  const refuse = (reason: EntryRefusal) => ({ ok: false, kind: "entry-refused", reason }) as const;
  if (entry.npx === null) return refuse("not-npm");

  const at = entry.npx.package.lastIndexOf("@");
  const name = at > 0 ? entry.npx.package.slice(0, at) : entry.npx.package;
  const version = at > 0 ? entry.npx.package.slice(at + 1) : "";
  if (!npmName.test(name) || name.length > 214) return refuse("not-plain-name");
  if (!exactVersion.test(version)) return refuse("not-exact-version");
  if (version !== entry.version) return refuse("not-entry-version");
  return {
    ok: true,
    adapter: { agent, name, version, args: entry.npx.args, env: entry.npx.env },
  };
}
