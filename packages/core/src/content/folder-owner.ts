import { lchown } from "node:fs/promises";
import { dirname } from "node:path";
import { nodeFileSystem, type FileSystemDetails } from "../filesystem/filesystem.js";

type OwnerFileSystem = {
  describe: (path: string) => Promise<FileSystemDetails | null>;
  /** Changes a symlink itself, never the file it points to. */
  lchown: (path: string, owner: number, group: number) => Promise<void>;
};

const nodeOwnerFileSystem: OwnerFileSystem = { describe: nodeFileSystem.describe, lchown };

/**
 * When Nido runs as root, a new item would belong to root and could block the account that owns
 * the folder. Only root can give files away, so for other accounts the item stays as it is.
 */
export async function takeOwnerFromFolder(
  path: string,
  fs: OwnerFileSystem = nodeOwnerFileSystem,
): Promise<void> {
  const [item, folder] = await Promise.all([fs.describe(path), fs.describe(dirname(path))]).catch(
    () => [null, null],
  );
  if (folder?.owner === undefined || folder.group === undefined) return;
  if (!item || item.owner === folder.owner) return;
  await fs.lchown(path, folder.owner, folder.group).catch(() => undefined);
}
