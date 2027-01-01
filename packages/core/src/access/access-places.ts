import { chmod, lstat, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { nidoStateFolder, type StateFolderOptions } from "../daemon/daemon-places.js";
import { isMissingPathError } from "../filesystem/file-errors.js";

/** Sign-ins stay on this computer even when the Home syncs. Returns null without a state folder. */
export function accessStateFolder(
  homePath: string,
  options: StateFolderOptions = {},
): string | null {
  // The service may not inherit XDG_STATE_HOME from the shell that runs `nido web pair`.
  const env = { ...(options.env ?? process.env), XDG_STATE_HOME: undefined };
  return nidoStateFolder("access", homePath, { ...options, env });
}

/** Files for one Home under this account's state folder. */
export type AccessPlaces = {
  state: string;
  programKey: string;
  connections: string;
  record: string;
  olderRecord: string;
};

/** Resolves the current and previous records alongside the sign-ins, program key, and connected apps. */
export function accessPlaces(folder: string): AccessPlaces {
  return {
    state: join(folder, "access.json"),
    programKey: join(folder, "api-key"),
    connections: join(folder, "connections.json"),
    record: join(folder, "record.jsonl"),
    olderRecord: join(folder, "record.1.jsonl"),
  };
}

/** A missing path is normal on first use. A loosened path may have exposed existing credentials. */
export type PlaceTrust = "missing" | "trusted" | "loosened";

export const ANY_ACCESS_BY_OTHERS = 0o077;

/** Rejects symlinks and checks ownership and forbidden permission bits on Unix. */
export async function placeTrust(
  path: string,
  kind: "file" | "folder",
  forbiddenBits: number,
  platform: NodeJS.Platform = process.platform,
): Promise<PlaceTrust> {
  let found;
  try {
    found = await lstat(path);
  } catch (error) {
    if (isMissingPathError(error)) return "missing";
    throw error;
  }
  if (kind === "file" ? !found.isFile() : !found.isDirectory()) return "loosened";
  if (platform === "win32") return "trusted";
  const own = process.getuid?.();
  if (own !== undefined && found.uid !== own) return "loosened";
  return (found.mode & forbiddenBits) === 0 ? "trusted" : "loosened";
}

/** Check the old permissions before calling this. Tightening them can hide earlier access. */
export async function prepareAccessFolder(folder: string): Promise<void> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  if (
    process.platform !== "win32" &&
    (await placeTrust(folder, "folder", ANY_ACCESS_BY_OTHERS)) !== "trusted"
  ) {
    await chmod(folder, 0o700);
  }
}
