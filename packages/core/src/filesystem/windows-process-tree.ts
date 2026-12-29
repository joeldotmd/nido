import { spawn } from "node:child_process";

/**
 * Ends the process `pid` and everything it started, on Windows only. `pid` must still be running:
 * Windows can't find the tree once its root is gone. Resolves when `taskkill` has finished, even if
 * it failed, so callers need their own fallback.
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
