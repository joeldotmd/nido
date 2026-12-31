import { Buffer } from "node:buffer";
import { execFile } from "node:child_process";
import { chmod, chown, stat } from "node:fs/promises";
import { promisify } from "node:util";
import type { FileSystemDetails } from "../../filesystem/filesystem.js";
import {
  peopleIn,
  readAccessList,
  removeAccessList,
  writeAccessList,
  type People,
} from "./linux-access-list.js";

const run = promisify(execFile);

export type NestAccess = {
  /** Rebuild the index when this mark changes. */
  mark: string;
  /** Apply permissions before writing any words. */
  apply: (path: string) => Promise<void>;
  /** Check access for all index readers. Owner-only indexes need no extra check. */
  isOpenToReaders: ((path: string, details: FileSystemDetails) => Promise<boolean>) | null;
};

const OWNER_ONLY = 0o600;
const READ = 0o4;
const READ_AND_ENTER = 0o5;

/** Windows grants full access to the owner and the system account. */
const WINDOWS_OWNERS = ["*S-1-3-4:F", "*S-1-5-18:F"];

/** Root doesn't need an explicit grant. */
const ROOT = "user 0";

/**
 * Share only on Linux, where we can check each file's permissions. If access is unclear,
 * keep the index private to avoid exposing words from restricted files.
 */
export async function nestAccess(nestRoot: string): Promise<NestAccess> {
  if (process.platform === "win32") {
    return ownerOnly(async (path) => {
      const grants = ["/inheritance:r", "/grant:r", ...WINDOWS_OWNERS];
      await run("icacls", [path, ...grants], { windowsHide: true });
    });
  }
  if (process.platform !== "linux") {
    return ownerOnly(async (path) => {
      // Inherited permissions could expose the index to other people.
      if (process.platform === "darwin") await run("/bin/chmod", ["-N", path]);
      await chmod(path, OWNER_ONLY);
    });
  }
  const { mode, uid, gid } = await stat(nestRoot);
  const list = await readAccessList(nestRoot);
  if (list === null) return ownerOnly((path) => chmod(path, OWNER_ONLY));

  const inNest = peopleIn(list, { mode, owner: uid, group: gid }, READ);
  // The index creator may differ from the Nest owner. Only group and named grants carry over.
  const readers = [...inNest.namedOrGroup].filter((reader) => reader !== ROOT);
  const apply = async (path: string) => {
    await chmod(path, OWNER_ONLY);
    if (readers.length === 0) return;
    const sameGroup = await chown(path, -1, gid).then(
      () => true,
      () => false,
    );
    if (list.length > 0) await writeAccessList(path, list, { sameGroup });
    else if (sameGroup) {
      await removeAccessList(path);
      await chmod(path, OWNER_ONLY | (mode & 0o060));
    }
  };
  return {
    mark: `${mode & 0o770}:${gid}:${Buffer.from(list).toString("hex")}`,
    apply,
    isOpenToReaders: readers.length === 0 ? null : isOpenTo(readers, inNest),
  };
}

const ownerOnly = (apply: NestAccess["apply"]): NestAccess => ({
  mark: "owner",
  apply,
  isOpenToReaders: null,
});

function isOpenTo(readers: readonly string[], inNest: People) {
  return async (path: string, { kind, mode = 0, owner = -1, group = -1 }: FileSystemDetails) => {
    const list = await readAccessList(path);
    if (list === null) return false;
    const needed = kind === "directory" ? READ_AND_ENTER : READ;
    const here = peopleIn(list, { mode, owner, group }, needed);
    // A file can deny access to a named member of a group that can read the index.
    if ([...here.refused].some((person) => person !== ROOT && !inNest.refused.has(person))) {
      return false;
    }
    return here.everyone || readers.every((reader) => here.allowed.has(reader));
  };
}
