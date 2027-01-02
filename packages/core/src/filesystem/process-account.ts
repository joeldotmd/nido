import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type ProcessAccount = { id: number; name: string };

/** The account a process runs under. Null when it's gone, and always on Windows. */
export async function processAccount(pid: number): Promise<ProcessAccount | null> {
  if (process.platform === "win32") return null;
  try {
    // `ps` cuts off long names, so ask it only for the number.
    const id = (await execFileAsync("ps", ["-o", "uid=", "-p", String(pid)])).stdout.trim();
    if (!/^\d+$/u.test(id)) return null;
    const name = await execFileAsync("id", ["-nu", id]).then(
      ({ stdout }) => stdout.trim(),
      () => id,
    );
    return { id: Number(id), name: name || id };
  } catch {
    return null;
  }
}
