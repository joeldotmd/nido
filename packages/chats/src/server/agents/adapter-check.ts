import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { connectAgent } from "../acp/connect";
import type { ConfigOption } from "../acp/driver";
import type { ClientInfo } from "../acp/v1";
import { startAgentProcess, type AgentProcess } from "../process/agent-process";
import { inOwnFolder } from "../process/own-folder";
import type { AdapterCommand } from "./adapter-install";

/** How long the start check may take. */
export const startCheckTimeoutMs = 60_000;

export type StartCheckOptions = {
  clientInfo: ClientInfo;
  /** The variable naming the agent's own settings folder, from the supported agents list. */
  settingsVariable: string;
  /** What the adapter needs to find the agent's own program, added to its environment. */
  env?: Readonly<Record<string, string>>;
  timeoutMs?: number;
  /** Stops the check: it ends as failed, and stops what it started. */
  signal?: AbortSignal;
};

/** A successful check returns the options the agent reported when the session opened. */
export type StartCheck =
  { ok: true; config: ConfigOption[] } | { ok: false; detail: string | null };

/**
 * Checks that an adapter starts and works with Chats, with no model call: it starts, answers
 * `initialize` in a protocol version Chats speaks, and opens a session in an empty folder. Nothing
 * is sent to the agent. Its home and settings folders are empty temporary ones, so the check never
 * reads or changes the user's own settings and sessions. The agent may not be signed in.
 */
export async function checkAdapterStarts(
  command: AdapterCommand,
  options: StartCheckOptions,
): Promise<StartCheck> {
  const work = await mkdtemp(path.join(tmpdir(), "nido-chats-start-check-"));
  const started: AgentProcess[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const home = path.join(work, "home");
    const settings = path.join(work, "settings");
    const cwd = path.join(work, "folder");
    await Promise.all([home, settings, cwd].map((folder) => mkdir(folder)));
    const env = {
      ...command.env,
      ...options.env,
      HOME: home,
      USERPROFILE: home,
      [options.settingsVariable]: settings,
    };
    const program = await inOwnFolder(path.join(work, "start"), { ...command, env });
    const start = async () => {
      const agent = await startAgentProcess({ ...program, log: () => {} });
      started.push(agent);
      return agent;
    };
    const check = async () => {
      const { driver } = await connectAgent(
        start,
        { onEvent: () => {}, onPermission: async () => "cancelled" },
        options.clientInfo,
      );
      try {
        return (await driver.newSession(cwd)).config;
      } finally {
        driver.close();
      }
    };
    const tooLong = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("The adapter didn't answer in time.")),
        options.timeoutMs ?? startCheckTimeoutMs,
      );
      options.signal?.addEventListener("abort", () => reject(new Error("The check was stopped.")));
      if (options.signal?.aborted) reject(new Error("The check was stopped."));
    });
    return { ok: true, config: await Promise.race([check(), tooLong]) };
  } catch (error) {
    const stderr = started.at(-1)?.stderrTail().at(-1)?.trim();
    return { ok: false, detail: stderr || (error instanceof Error ? error.message : null) };
  } finally {
    clearTimeout(timer);
    await Promise.all(started.map((agent) => agent.stop()));
    await rm(work, { recursive: true, force: true });
  }
}
