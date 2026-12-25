import { spawn, type ChildProcess } from "node:child_process";

/** How long the agent and what it started get after SIGTERM before SIGKILL. */
export const killAfterMs = 1_500;

const pollMs = 25;

/**
 * Stops an agent and everything it started. Whatever happens, the agent's program has exited
 * when this resolves. On macOS and Linux its process group is gone by then, or was sent SIGKILL,
 * whose effect isn't waited for.
 *
 * An agent's program may leave work behind: Claude Code's adapter can die while its `claude`
 * process keeps running the turn alone. So the stop goes to the whole process group or process
 * tree, never to the agent's PID only.
 *
 * `groupOutlivedAgent` says whether anything was left in the group when the agent exited, as
 * `groupExists` found at that moment.
 */
export async function stopProcessTree(
  child: ChildProcess,
  pid: number,
  exited: Promise<unknown>,
  groupOutlivedAgent: () => boolean,
) {
  if (process.platform === "win32") return stopOnWindows(child, pid, exited);

  child.stdin?.end();
  // The detached agent's PID is its process group ID. POSIX reserves that ID while the group
  // exists. After the agent exits, signal only if the group still had members at exit. Otherwise
  // the ID may already belong to another process. A race remains if the last survivor exits and
  // the ID is reused before we signal.
  if (isRunning(child) || groupOutlivedAgent()) {
    signalGroup(pid, "SIGTERM");
    if (!(await groupGoneWithin(pid, killAfterMs))) signalGroup(pid, "SIGKILL");
  }
  await exited;
}

/** Whether anything is still in the process group `group`. Always false on Windows. */
export function groupExists(group: number): boolean {
  if (process.platform === "win32") return false;
  try {
    process.kill(-group, 0);
    return true;
  } catch (error) {
    // EPERM means the ID now belongs to someone else's processes: ours are gone.
    const code = errorCode(error);
    return code !== "ESRCH" && code !== "EPERM";
  }
}

// Windows console programs lack SIGTERM and there's no process group to signal. Run `taskkill /T`
// before closing stdin because it needs the live root PID to find descendants. Closing stdin
// afterward is just cleanup. Agents save sessions as they go, so immediate termination risks no
// more loss than a crash. If the agent exits on its own, children can survive.
async function stopOnWindows(child: ChildProcess, pid: number, exited: Promise<unknown>) {
  if (isRunning(child)) await taskkillTree(pid);
  child.stdin?.end();
  const timer = setTimeout(() => child.kill("SIGKILL"), killAfterMs);
  await exited;
  clearTimeout(timer);
}

function isRunning(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

function taskkillTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    const taskkill = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    // A failed taskkill (the tree already gone) still lets the fallback kill run.
    taskkill.once("error", () => resolve());
    taskkill.once("exit", () => resolve());
  });
}

function signalGroup(group: number, signal: NodeJS.Signals) {
  try {
    process.kill(-group, signal);
  } catch {
    // ESRCH: the group is already empty.
  }
}

async function groupGoneWithin(group: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (groupExists(group)) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return true;
}

/** The `code` of a Node system error, such as `ESRCH`. */
export function errorCode(error: unknown): string | undefined {
  return error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;
}
