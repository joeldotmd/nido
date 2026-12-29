import { spawn } from "node:child_process";

/**
 * On Windows, asks `taskkill` to end process `pid` and all its descendants. Call this while
 * the root process is still running. Once it exits, Windows can't find the tree.
 * The promise resolves even if `taskkill` fails, so callers need their own fallback.
 */
export function endWindowsProcessTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    const taskkill = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    taskkill.once("error", () => resolve());
    taskkill.once("exit", () => resolve());
  });
}
