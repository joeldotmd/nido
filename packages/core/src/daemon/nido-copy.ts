import { realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileErrorCode } from "../filesystem/file-errors.js";
import type { NidoCopy } from "./daemon-contract.js";

/** The file `nido-update` writes in the top folder of every version it installs. */
export const INSTALLED_COPY_MARKER = ".nido-installed";

/** The copy whose top folder is `topFolder`: installed when it holds `INSTALLED_COPY_MARKER`. */
export async function nidoCopyAt(topFolder: string): Promise<NidoCopy> {
  const folder = await realpath(topFolder);
  try {
    return { folder, installed: (await stat(join(folder, INSTALLED_COPY_MARKER))).isFile() };
  } catch (error) {
    if (fileErrorCode(error) === "ENOENT") return { folder, installed: false };
    throw error;
  }
}
