import { hostname as systemHostname } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { fileErrorCode, plainFileErrorReason } from "../filesystem/file-errors.js";
import { nodeFileSystem, type FileSystem } from "../filesystem/filesystem.js";
import { UuidV7Schema } from "../setup/execution/metadata.js";
import { createId } from "../utils/id.js";
import { VersioningError, versioningFailure } from "./versioning-errors.js";

const NAME_MAX_LENGTH = 64;

export const DeviceIdentitySchema = z.object({
  version: z.literal(1),
  id: UuidV7Schema,
  /** One line, shown next to a version. Null when the computer has no name. */
  name: z
    .string()
    .min(1)
    .max(NAME_MAX_LENGTH)
    .regex(/^[^\p{Cc}]+$/u)
    .nullable(),
  createdAt: z.string().datetime({ offset: true }),
});

export type DeviceIdentity = z.infer<typeof DeviceIdentitySchema>;

export type DeviceIdentityFileSystem = Pick<
  FileSystem,
  "stat" | "readText" | "writeText" | "mkdir"
> &
  Required<Pick<FileSystem, "writeTextExclusive">>;

export type EnsureDeviceIdentityOptions = {
  fs?: DeviceIdentityFileSystem;
  hostname?: () => string;
  idFactory?: () => string;
  now?: () => Date;
};

export function deviceIdentityPath(stateFolder: string): string {
  return join(stateFolder, "device.json");
}

/** The host name up to its first dot. */
export function defaultDeviceName(hostname: string): string | null {
  const name = (hostname.split(".")[0] ?? "")
    .replace(/\p{Cc}/gu, "")
    .trim()
    .slice(0, NAME_MAX_LENGTH);
  return name === "" ? null : name;
}

// Another process may have created the file but not yet written the ID.
const EMPTY_FILE_RETRIES = 10;
const EMPTY_FILE_WAIT_MS = 25;

/** If the file stays empty, assume the writer crashed before any process could read an ID. */
async function readIdentity(
  path: string,
  fs: Pick<FileSystem, "stat" | "readText">,
): Promise<DeviceIdentity | "missing" | "empty"> {
  const invalid = (detail: string) => new VersioningError("device-invalid", { path, detail });
  const entry = await fs.stat(path);
  if (entry === null) return "missing";
  if (entry.kind !== "file") throw invalid("not a file");

  let text = "";
  for (let attempt = 0; attempt <= EMPTY_FILE_RETRIES; attempt += 1) {
    if (attempt > 0) await sleep(EMPTY_FILE_WAIT_MS);
    try {
      text = await fs.readText(path);
    } catch (error) {
      throw invalid(plainFileErrorReason(error));
    }
    if (text.trim() !== "") break;
  }
  if (text.trim() === "") return "empty";

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("not valid JSON");
  }
  const parsed = DeviceIdentitySchema.safeParse(value);
  if (!parsed.success) throw invalid(z.prettifyError(parsed.error));
  return parsed.data;
}

/**
 * Returns this computer's identity from the monitor's state folder, creating it on first use. It
 * stays out of the Home, which may be synced to other computers. A broken file is an error and is
 * never rewritten: a new ID would make this computer look like another one.
 */
export async function ensureDeviceIdentity(
  stateFolder: string,
  options: EnsureDeviceIdentityOptions = {},
): Promise<DeviceIdentity> {
  const fs = options.fs ?? nodeFileSystem;
  const path = deviceIdentityPath(stateFolder);
  const identity: DeviceIdentity = {
    version: 1,
    id: (options.idFactory ?? createId)(),
    name: defaultDeviceName((options.hostname ?? systemHostname)()),
    createdAt: (options.now ?? (() => new Date()))().toISOString(),
  };
  const content = `${JSON.stringify(identity, null, 2)}\n`;
  try {
    let found = await readIdentity(path, fs);
    if (found === "missing") {
      await fs.mkdir(stateFolder);
      try {
        await fs.writeTextExclusive(path, content, 0o600);
        return identity;
      } catch (error) {
        if (fileErrorCode(error) !== "EEXIST") throw error;
        // Another process created it first, so its identity counts.
        found = await readIdentity(path, fs);
      }
    }
    if (typeof found !== "string") return found;
    // Two processes may fill the same empty file. Read it back to use the ID on disk.
    await fs.writeText(path, content);
    const written = await readIdentity(path, fs);
    return typeof written === "string" ? identity : written;
  } catch (error) {
    throw versioningFailure(error, stateFolder);
  }
}
