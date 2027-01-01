import { rename, stat } from "node:fs/promises";
import type { FileRight } from "../actions/action.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { accessPlaces, prepareAccessFolder } from "./access-places.js";

/** Record the session ID for a sign-in. Never include a token, link, code, or program key. */
export type AccessEvent =
  | { event: "code-made"; session?: string }
  | { event: "signed-in"; session: string; browser: string; address: string; with: "link" | "code" }
  | { event: "wrong-link" | "wrong-code" | "too-many-tries"; visitor: string }
  | { event: "code-ended" }
  | { event: "signed-out"; session: string; browser: string }
  | { event: "sign-out-time-changed"; days: number | null; ended: number }
  | { event: "tries-not-recorded" }
  | { event: "app-connected"; app: string; rights: readonly FileRight[] }
  | {
      event: "app-rights-changed";
      app: string;
      rights: readonly FileRight[];
      from: "settings" | "terminal" | "link" | "app";
    }
  | { event: "app-asked-for-changes"; app: string }
  | { event: "app-removed"; app: string; from: "settings" | "terminal" | "unused" }
  | { event: "app-removal-time-changed"; days: number | null }
  | {
      event: "key-replaced" | "browsers-signed-out" | "apps-removed";
      reason: "loosened" | "unreadable";
    };

const MAX_RECORD_BYTES = 1024 * 1024;

/** Keeps one previous file so repeated sign-in attempts cannot fill the disk indefinitely. */
export async function recordAccess(
  folder: string,
  event: AccessEvent,
  now: number = Date.now(),
): Promise<void> {
  const { record, olderRecord } = accessPlaces(folder);
  await prepareAccessFolder(folder);
  const size = await stat(record).then(
    (file) => file.size,
    () => null,
  );
  if (size !== null && size > MAX_RECORD_BYTES) await rename(record, olderRecord);
  if (size === null || size > MAX_RECORD_BYTES) {
    // Create the record with private permissions unless another process created it first.
    await nodeFileSystem.writeTextExclusive!(record, "", 0o600).catch(() => undefined);
  }
  await nodeFileSystem.appendText!(
    record,
    `${JSON.stringify({ at: new Date(now).toISOString(), ...event })}\n`,
  );
}
