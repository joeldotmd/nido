/** How much room versions need on the disk. */
import { statfs } from "node:fs/promises";

const MB = 1024 ** 2;
const GB = 1024 ** 3;

/** This much stays free after every save. */
export const SPACE_TO_KEEP_BYTES = 500 * MB;

/** Asks before a first version that's larger than this, or than this share of the free space. */
const ASK_OVER_BYTES = GB;
const ASK_OVER_SHARE = 0.1;
const KEEP_AFTER_FIRST_BYTES = GB;

/** The free space where `folder` is. Null when the system can't tell. Tests replace it. */
export type FreeBytes = (folder: string) => Promise<number | null>;

export const freeBytesAt: FreeBytes = async (folder) => {
  try {
    const { bavail, blocks, bsize } = await statfs(folder);
    // Some network and virtual drives report zero for everything.
    return blocks > 0 ? bavail * bsize : null;
  } catch {
    return null;
  }
};

export type FirstVersionRoom = {
  /** `ask` means that it fits, but takes up a lot of room. */
  answer: "fits" | "ask" | "refuse";
  estimatedBytes: number;
  freeBytes: number | null;
  /** How much has to be free, or it's refused. */
  neededBytes: number;
};

/** `estimatedBytes` is the size of all files to save. Compression usually makes them smaller. */
export function firstVersionRoom(
  estimatedBytes: number,
  freeBytes: number | null,
): FirstVersionRoom {
  const neededBytes = estimatedBytes + KEEP_AFTER_FIRST_BYTES;
  const isLarge =
    estimatedBytes > ASK_OVER_BYTES ||
    (freeBytes !== null && estimatedBytes > freeBytes * ASK_OVER_SHARE);
  const isRefused = freeBytes !== null && neededBytes > freeBytes;
  const answer = isRefused ? "refuse" : isLarge ? "ask" : "fits";
  return { answer, estimatedBytes, freeBytes, neededBytes };
}
