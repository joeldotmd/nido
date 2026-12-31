/** `writer.lock` says which monitor saves the versions of a Home. Every account can read it. */
import { createHash } from "node:crypto";
import { hostname } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { nodeFileSystem as fs } from "../filesystem/filesystem.js";
import { isProcessRunning } from "../filesystem/process-liveness.js";
import { lockHolder, ProcessLockSchema, takeProcessLock } from "../filesystem/process-lock.js";
import { readRecordText } from "../filesystem/regular-file.js";
import { DeviceIdentitySchema, type DeviceIdentity } from "./device-identity.js";
import { ensureOwnFolder, READABLE_FILE, READABLE_FOLDER } from "./own-access.js";
import { versioningFailure } from "./versioning-errors.js";
import { versioningRoot } from "./versioning-paths.js";

const PlaceSchema = z.object({
  computer: z.string(),
  deviceId: DeviceIdentitySchema.shape.id,
  deviceName: DeviceIdentitySchema.shape.name,
});
const WriterLockSchema = ProcessLockSchema.extend(PlaceSchema.shape);

export type HistoryWriter =
  | { status: "none" }
  | { status: "this-computer"; pid: number }
  /** Nobody here can check whether that monitor still runs. */
  | { status: "other-computer"; deviceName: string | null }
  /** The lock can't be read, so someone may be saving. */
  | { status: "unknown" };

const writerLockPath = (homePath: string) => join(versioningRoot(homePath), "writer.lock");

/**
 * The same for every account and after a restart, unlike `computerMark`. Two computers with one
 * name look the same.
 */
function namedComputer(): string {
  return createHash("sha256").update(`${process.platform}\0${hostname()}`).digest("hex");
}

/** Pass `deviceId` to recognize this computer after its name changed. */
export async function readHistoryWriter(
  homePath: string,
  { deviceId }: { deviceId?: string } = {},
): Promise<HistoryWriter> {
  try {
    const text = await readRecordText(fs, writerLockPath(homePath));
    if (text === null) return { status: "none" };
    const lock = WriterLockSchema.parse(JSON.parse(text));
    if (lock.computer !== namedComputer() && lock.deviceId !== deviceId) {
      return { status: "other-computer", deviceName: lock.deviceName };
    }
    return (await isProcessRunning(lockHolder(lock)))
      ? { status: "this-computer", pid: lock.pid }
      : { status: "none" };
  } catch {
    return { status: "unknown" };
  }
}

/**
 * Makes this process the only one that saves versions in the Home, or returns null while another
 * one is. Call it once per process: a lock that names this process counts as left behind.
 */
export async function takeWriterLock(
  homePath: string,
  device: DeviceIdentity,
): Promise<(() => Promise<void>) | null> {
  const lockFile = writerLockPath(homePath);
  const writer = await readHistoryWriter(homePath, { deviceId: device.id });
  if (writer.status === "this-computer") {
    // `bun --watch` starts the monitor again in the same process.
    if (writer.pid !== process.pid) return null;
    await fs.remove(lockFile);
  } else if (writer.status !== "none") {
    return null;
  }
  const computer = namedComputer();
  try {
    await ensureOwnFolder(versioningRoot(homePath), READABLE_FOLDER);
    return await takeProcessLock(lockFile, {
      fs,
      // Only for taking over a lock left behind. A lock in use was seen above.
      timeoutMs: 5000,
      unreadable: "held",
      mode: READABLE_FILE,
      details: { computer, deviceId: device.id, deviceName: device.name },
      isElsewhere: (lock) => {
        const { data } = PlaceSchema.safeParse(lock);
        return data?.computer !== computer && data?.deviceId !== device.id;
      },
    });
  } catch (error) {
    throw versioningFailure(error, versioningRoot(homePath));
  }
}
