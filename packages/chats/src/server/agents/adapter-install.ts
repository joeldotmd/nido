import { mkdir, mkdtemp, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { chatsStatePlaces } from "@nido/core";
import { z } from "zod";
import type { InstallAsker, InstallStep } from "../../contract";
import type { ClientInfo } from "../acp/v1";
import { bunInstall, type BunInstallFailure } from "../process/bun-install";
import { checkAdapterStarts } from "./adapter-check";
import { saveAgentOptions } from "./agent-options";
import { currentAdapterVersion, recordInstalledAdapter } from "./installed-adapters";
import { readRegistry, readSavedRegistry, type RegistryFailure } from "./registry";
import {
  listedAdapter,
  listedAgentName,
  supportedAgent,
  type EntryRefusal,
  type ListedAdapter,
} from "./supported-agents";

// Installs the adapter version the ACP Registry lists for a supported agent into Chats' state
// folder, `agents/<agent-id>/<version>/`. Bun installs it in two steps: the first writes a lockfile
// from npm's own hashes, downloading only package lists; the second installs from that lockfile
// without optional packages, so an adapter's optional copy of its agent is never downloaded. Both
// steps run no install scripts and use an empty cache of their own, since Bun trusts a package it
// already has in its cache without checking its hash. Then the new adapter must start and open a
// session. Everything happens in a temporary folder that is renamed into place only when it all
// passed, so a failed install leaves nothing behind. The folder's own `package.json` keeps the
// registry entry's `args` and `env`, so each version starts as its entry said, whatever the
// registry lists later.

/** How to start an installed adapter. */
export type AdapterCommand = { command: string; args: string[]; env: Record<string, string> };

export type InstalledAdapter = {
  agentId: string;
  version: string;
  folder: string;
  command: AdapterCommand;
};

/** Why an install failed. `detail` is the installer's own last error line, when it gave one. */
export type InstallFailure =
  | { kind: "not-supported" }
  | { kind: "registry"; failure: RegistryFailure }
  | { kind: "not-listed" }
  | { kind: "entry-refused"; reason: EntryRefusal }
  | BunInstallFailure
  | { kind: "adapter-invalid" }
  | { kind: "start-check"; detail: string | null };

export type InstallResult =
  { ok: true; adapter: InstalledAdapter } | { ok: false; failure: InstallFailure };

export type InstallAdapterOptions = {
  /** The Chats state folder, from `chatsStateFolder`. */
  stateFolder: string;
  agentId: string;
  /** How Chats introduces itself to the adapter in the start check. */
  clientInfo: ClientInfo;
  /** What the adapter needs to find the agent's own program, such as its path. */
  programEnv?: Readonly<Record<string, string>>;
  /** The ACP Registry's address. Tests pass their own server's. */
  registryUrl?: string;
  /** The npm registry Bun installs from. Unset, Bun uses its own setting. */
  npmRegistry?: string;
  stepTimeoutMs?: number;
  startCheckTimeoutMs?: number;
  /** Cancels the install: it stops what runs, removes its temporary folder and ends as `canceled`. */
  signal?: AbortSignal;
  /** Who asked, recorded with the version installed. An agent unless Nido's screens said so. */
  askedBy?: InstallAsker;
  /** Told each step as the install reaches it, and the download's size as it grows. */
  onStep?: (step: InstallStep) => void;
};

// One install per agent at a time: a second request joins the first.
const running = new Map<string, Promise<InstallResult>>();

/**
 * Installs the adapter version the ACP Registry lists for `agentId`, unless it is already the one
 * Chats runs. Never throws for an install that fails: the result says why.
 */
export function installAdapter(options: InstallAdapterOptions): Promise<InstallResult> {
  const key = `${options.stateFolder}\0${options.agentId}`;
  const existing = running.get(key);
  if (existing) return existing;
  const install = runInstall(options)
    .catch((error: unknown): InstallResult => ({
      ok: false,
      failure: options.signal?.aborted ? { kind: "canceled" } : thrownFailure(error),
    }))
    .finally(() => running.delete(key));
  running.set(key, install);
  return install;
}

async function runInstall(options: InstallAdapterOptions): Promise<InstallResult> {
  const canceled = () => options.signal?.aborted === true;
  // Once canceled, every failure that follows is the cancel's doing.
  const fail = (failure: InstallFailure): InstallResult => ({
    ok: false,
    failure: canceled() ? { kind: "canceled" } : failure,
  });
  if (canceled()) return fail({ kind: "canceled" });
  const agent = supportedAgent(options.agentId);
  if (agent === null) return fail({ kind: "not-supported" });
  const step = options.onStep ?? (() => {});
  step({ kind: "finding-version" });

  const places = chatsStatePlaces(options.stateFolder);
  const read = await readRegistry({
    savedPath: places.registry,
    url: options.registryUrl,
    signal: options.signal,
  });
  if (canceled()) return fail({ kind: "canceled" });
  if (read.source === "none") return fail({ kind: "registry", failure: read.failure });
  const listed = listedAdapter(options.agentId, read.registry);
  if (!listed.ok) {
    return fail(
      listed.kind === "entry-refused"
        ? { kind: listed.kind, reason: listed.reason }
        : { kind: listed.kind },
    );
  }
  const adapter = listed.adapter;
  const target = places.agentVersion(options.agentId, adapter.version);

  // Already in place, unless its folder can't be started (such as one written before the folder kept
  // its start settings): then it's written again.
  if ((await currentAdapterVersion(places.agents, options.agentId)) === adapter.version) {
    const command = await installedAdapterCommand(options.stateFolder, options.agentId);
    if (command !== null) {
      return { ok: true, adapter: installed(options.agentId, adapter, target, command) };
    }
  }

  const agentFolder = path.dirname(target);
  await mkdir(agentFolder, { recursive: true, mode: 0o700 });
  const temporary = await mkdtemp(path.join(agentFolder, ".install-"));
  try {
    step({ kind: "downloading", version: adapter.version, bytes: 0 });
    const download = await installPackage(temporary, adapter, options);
    if (!download.ok) return fail(download.failure);
    step({ kind: "starting", version: adapter.version, bytes: download.bytes });
    const candidate = await adapterCommand(temporary, adapter);
    if (candidate === null) return fail({ kind: "adapter-invalid" });
    const check = await checkAdapterStarts(candidate, {
      clientInfo: options.clientInfo,
      settingsVariable: agent.settingsVariable,
      env: options.programEnv,
      timeoutMs: options.startCheckTimeoutMs,
      signal: options.signal,
    });
    if (!check.ok) return fail({ kind: "start-check", detail: check.detail });
    // The last point a cancel can stop: after it, the new version is in place.
    if (canceled()) return fail({ kind: "canceled" });
    await rm(target, { recursive: true, force: true });
    await rename(temporary, target);
    const command = await adapterCommand(target, adapter);
    if (command === null) return fail({ kind: "adapter-invalid" });
    const askedBy = options.askedBy ?? "agent";
    await recordInstalledAdapter(places.agents, options.agentId, adapter.version, askedBy);
    // The startup check uses empty settings, so keep any existing list from the user's sessions.
    // Saving options for the first chat is optional. A write failure shouldn't block installation.
    await saveAgentOptions(
      options.stateFolder,
      options.agentId,
      check.offered,
      { model: true, effort: true, mode: true },
      { onlyFirst: true },
    ).catch(() => undefined);
    return { ok: true, adapter: installed(options.agentId, adapter, target, command) };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

function installed(
  agentId: string,
  adapter: ListedAdapter,
  folder: string,
  command: AdapterCommand,
): InstalledAdapter {
  return { agentId, version: adapter.version, folder, command };
}

/** Reports install progress using the size of the Bun cache. */
async function installPackage(
  folder: string,
  adapter: ListedAdapter,
  options: InstallAdapterOptions,
) {
  const manifest = {
    private: true,
    dependencies: { [adapter.name]: adapter.version },
    adapter: { args: adapter.args, env: adapter.env },
  };
  return bunInstall(folder, manifest, {
    npmRegistry: options.npmRegistry,
    stepTimeoutMs: options.stepTimeoutMs,
    signal: options.signal,
    onBytes: (bytes) => options.onStep?.({ kind: "downloading", version: adapter.version, bytes }),
  });
}

/** The kind of an error thrown during an install: a full disk, or else its message. */
function thrownFailure(error: unknown): InstallFailure {
  if (!(error instanceof Error)) return { kind: "failed", detail: null };
  if ("code" in error && error.code === "ENOSPC") return { kind: "disk-full" };
  return { kind: "failed", detail: error.message };
}

/** The parts of the adapter's `package.json` read here. */
const AdapterManifestSchema = z.object({
  version: z.string(),
  bin: z.union([z.string(), z.record(z.string(), z.string())]),
});

/**
 * How to start the adapter installed in `folder`: Bun runs its program, with the entry's args and
 * env. Null when the package there isn't the listed version, or its program file is missing or
 * outside its package.
 */
async function adapterCommand(
  folder: string,
  adapter: ListedAdapter,
): Promise<AdapterCommand | null> {
  const packageFolder = path.join(folder, "node_modules", ...adapter.name.split("/"));
  let text: string;
  try {
    text = await readFile(path.join(packageFolder, "package.json"), "utf8");
  } catch {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const manifest = AdapterManifestSchema.safeParse(value);
  if (!manifest.success || manifest.data.version !== adapter.version) return null;
  const entry = programEntry(manifest.data.bin, adapter.name);
  if (entry === null) return null;
  const program = path.resolve(packageFolder, entry);
  if (!program.startsWith(packageFolder + path.sep)) return null;
  const file = await stat(program).catch(() => null);
  if (file === null || !file.isFile()) return null;
  return { command: process.execPath, args: [program, ...adapter.args], env: adapter.env };
}

/** The `package.json` an install writes in its folder: the adapter, and how its entry starts it. */
const InstallManifestSchema = z.object({
  dependencies: z.record(z.string(), z.string()),
  adapter: z.object({
    args: z.array(z.string()),
    env: z.record(z.string(), z.string()),
  }),
});

/**
 * How to start the adapter version Chats runs for `agentId`: the one `agents/agents.json` records
 * as current, from its folder in the state folder. Null when none is installed, or its folder
 * isn't a whole install.
 */
export async function installedAdapterCommand(
  stateFolder: string,
  agentId: string,
): Promise<AdapterCommand | null> {
  const agent = supportedAgent(agentId);
  if (agent === null) return null;
  const places = chatsStatePlaces(stateFolder);
  const version = await currentAdapterVersion(places.agents, agentId);
  if (version === null) return null;
  const folder = places.agentVersion(agentId, version);
  const text = await readFile(path.join(folder, "package.json"), "utf8").catch(() => null);
  if (text === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const manifest = InstallManifestSchema.safeParse(value);
  if (!manifest.success) return null;
  const packages = Object.entries(manifest.data.dependencies);
  const [only] = packages;
  if (packages.length !== 1 || only === undefined || only[1] !== version) return null;
  const { args, env } = manifest.data.adapter;
  return adapterCommand(folder, { agent, name: only[0], version, args, env });
}

/**
 * The name the ACP Registry gives the supported agent `agentId`, from Chats' saved copy of it, or
 * the supported list's own before Chats has read the registry. Null for an agent off the list.
 */
export async function installableAgentName(
  stateFolder: string,
  agentId: string,
): Promise<string | null> {
  const agent = supportedAgent(agentId);
  if (agent === null) return null;
  const registry = await readSavedRegistry(chatsStatePlaces(stateFolder).registry);
  return listedAgentName(agent, registry);
}

/** The package's program: its only one, or the one named after the package. */
function programEntry(bin: string | Record<string, string>, name: string): string | null {
  if (typeof bin === "string") return bin;
  const entries = Object.entries(bin);
  if (entries.length === 1) return entries[0]?.[1] ?? null;
  const own = name.split("/").at(-1);
  return entries.find(([program]) => program === own)?.[1] ?? null;
}
