import { z } from "zod";
import { readTextIfFile, writeTextFile } from "../thread-state/files";

/** Where the ACP Registry is published. */
export const acpRegistryUrl =
  "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";

/** How long a registry read may take, and how large an answer may be. */
export const registryLimits = { timeoutMs: 15_000, bytes: 4 * 1024 * 1024, agents: 2000 };

/** One agent the registry lists, with what Chats uses of its entry. */
export type RegistryAgent = {
  /** The registry's ID for the agent, such as `claude-acp`. */
  id: string;
  name: string;
  /** The newest version the registry lists. */
  version: string;
  /**
   * The npm package as the entry gives it (`name@version`), and what to add when starting it; null
   * when the agent isn't offered that way.
   */
  npx: { package: string; args: string[]; env: Record<string, string> } | null;
};

export type Registry = { agents: RegistryAgent[] };

/** Why the network read gave no registry. */
export type RegistryFailure =
  | { kind: "unreachable" }
  | { kind: "timeout" }
  | { kind: "status"; status: number }
  | { kind: "too-large" }
  | { kind: "invalid" };

/**
 * A registry read: the network's answer, else the copy saved by the last good read, else none.
 * `failure` says why the network gave no registry.
 */
export type RegistryRead =
  | { source: "network"; registry: Registry }
  | { source: "saved"; registry: Registry; failure: RegistryFailure }
  | { source: "none"; failure: RegistryFailure };

export type ReadRegistryOptions = {
  /** The saved copy, `chatsStatePlaces(folder).registry`. */
  savedPath: string;
  url?: string;
  timeoutMs?: number;
  maxBytes?: number;
  /** Stops the network read, which then counts as failed: the saved copy is used. */
  signal?: AbortSignal;
};

const AgentEntrySchema = z.object({
  id: z.string().min(1).max(256),
  name: z.string().min(1).max(256),
  version: z.string().min(1).max(256),
  distribution: z.object({
    npx: z
      .object({
        package: z.string().min(1).max(256),
        args: z.array(z.string().max(4096)).max(64).default([]),
        env: z.record(z.string().max(256), z.string().max(4096)).default({}),
      })
      .optional(),
  }),
});

/** The file's own shape. Each entry is checked on its own, so one odd entry hides only itself. */
const RegistryFileSchema = z.object({
  version: z.string().min(1),
  agents: z.array(z.unknown()).max(registryLimits.agents),
});

/**
 * Reads the ACP Registry from the network and saves the answer to `savedPath` through a temporary
 * file and a rename. When the network fails or answers with something that isn't a registry, the
 * saved copy is used and kept as it was. A saved copy that can't be read counts as none.
 */
export async function readRegistry(options: ReadRegistryOptions): Promise<RegistryRead> {
  const fetched = await fetchRegistry(
    options.url ?? acpRegistryUrl,
    options.timeoutMs ?? registryLimits.timeoutMs,
    options.maxBytes ?? registryLimits.bytes,
    options.signal,
  );
  if (fetched.ok) {
    await writeTextFile(options.savedPath, fetched.text);
    return { source: "network", registry: fetched.registry };
  }
  const saved = await readSavedRegistry(options.savedPath);
  if (saved === null) return { source: "none", failure: fetched.failure };
  return { source: "saved", registry: saved, failure: fetched.failure };
}

/** The saved copy, or null when there is none or it isn't a registry. */
export async function readSavedRegistry(savedPath: string): Promise<Registry | null> {
  const text = await readTextIfFile(savedPath);
  return text === null ? null : parseRegistry(text);
}

/** The registry in `text`, or null when it isn't one. */
export function parseRegistry(text: string): Registry | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const file = RegistryFileSchema.safeParse(value);
  if (!file.success) return null;
  const agents: RegistryAgent[] = [];
  for (const entry of file.data.agents) {
    const agent = AgentEntrySchema.safeParse(entry);
    if (!agent.success) continue;
    const { id, name, version, distribution } = agent.data;
    agents.push({ id, name, version, npx: distribution.npx ?? null });
  }
  return { agents };
}

type Fetched =
  { ok: true; text: string; registry: Registry } | { ok: false; failure: RegistryFailure };

async function fetchRegistry(
  url: string,
  timeoutMs: number,
  maxBytes: number,
  stop?: AbortSignal,
): Promise<Fetched> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = stop ? AbortSignal.any([timeout, stop]) : timeout;
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false, failure: { kind: "status", status: response.status } };
    }
    const text = await readLimited(response, maxBytes);
    if (text === null) return { ok: false, failure: { kind: "too-large" } };
    const registry = parseRegistry(text);
    if (registry === null) return { ok: false, failure: { kind: "invalid" } };
    return { ok: true, text, registry };
  } catch {
    return { ok: false, failure: { kind: timeout.aborted ? "timeout" : "unreachable" } };
  }
}

/** The body as text, or null once it passes `maxBytes`. */
async function readLimited(response: Response, maxBytes: number): Promise<string | null> {
  const declared = Number(response.headers.get("content-length"));
  if (declared > maxBytes) {
    await response.body?.cancel();
    return null;
  }
  if (response.body === null) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
