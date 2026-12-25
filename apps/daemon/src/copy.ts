import { resolve } from "node:path";
import { nidoCopyAt, type NidoCopy } from "@nido/core";

/** The top folder of the copy of Nido this code is in: three up from `apps/daemon/src`. */
const COPY_FOLDER = resolve(import.meta.dir, "..", "..", "..");

/** The copy of Nido this code runs from. */
export function thisCopy(): Promise<NidoCopy> {
  return nidoCopyAt(COPY_FOLDER);
}
