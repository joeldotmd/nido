import { lstat, readFile, rm } from "node:fs/promises";
import { z } from "zod";
import { writeTextFileAtomic } from "../filesystem/atomic-write.js";
import { isMissingPathError } from "../filesystem/file-errors.js";
import { takeFileLock } from "../filesystem/file-lock.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import {
  accessPlaces,
  ANY_ACCESS_BY_OTHERS,
  placeTrust,
  prepareAccessFolder,
} from "./access-places.js";
import { recordAccess } from "./access-record.js";

export const DEFAULT_UNUSED_LIMIT_MS = 30 * 24 * 60 * 60_000;

const HashSchema = z.string().regex(/^[0-9a-f]{64}$/);

const BrowserSessionSchema = z.object({
  id: z.string(),
  tokenHash: HashSchema,
  origin: z.string(),
  host: z.string(),
  browser: z.string(),
  createdAt: z.number(),
  lastUsedAt: z.number(),
  cookieSentAt: z.number(),
  pairing: z.string().optional(),
});
/** The session ID can go in the access record. Only the browser keeps the token. */
export type BrowserSession = z.infer<typeof BrowserSessionSchema>;

const PairingSchema = z.object({
  id: z.string(),
  linkHash: HashSchema,
  codeHash: HashSchema.nullable(),
  expiresAt: z.number(),
  wrongCodes: z.number(),
  madeBy: z.string().optional(),
});
/** A null code hash disables code entry while the link still works. */
export type Pairing = z.infer<typeof PairingSchema>;

const AccessStateSchema = z.object({
  version: z.literal(1),
  unusedLimitMs: z.number().nullable().default(DEFAULT_UNUSED_LIMIT_MS),
  sessions: z.array(BrowserSessionSchema),
  pairings: z.array(PairingSchema),
});
/** Sign-ins and unused pairings shared by the CLI and API for one Home on this computer. */
export type AccessState = z.infer<typeof AccessStateSchema>;

/** A problem means the empty state replaces data we can no longer trust. */
export type AccessStateRead = {
  state: AccessState;
  problem: "loosened" | "unreadable" | null;
};

const emptyState = (): AccessState => ({
  version: 1,
  unusedLimitMs: DEFAULT_UNUSED_LIMIT_MS,
  sessions: [],
  pairings: [],
});

const WRITABLE_BY_OTHERS = 0o022;

/** Treats an untrusted file or parent folder as a sign-out, even if the JSON looks valid. */
export async function readAccessState(folder: string): Promise<AccessStateRead> {
  const { state: path } = accessPlaces(folder);
  const file = await placeTrust(path, "file", WRITABLE_BY_OTHERS);
  if (file === "missing") return { state: emptyState(), problem: null };
  const parent = await placeTrust(folder, "folder", WRITABLE_BY_OTHERS);
  if (file === "loosened" || parent === "loosened") {
    return { state: emptyState(), problem: "loosened" };
  }
  try {
    return {
      state: AccessStateSchema.parse(JSON.parse(await readFile(path, "utf8"))),
      problem: null,
    };
  } catch (error) {
    if (isMissingPathError(error)) return { state: emptyState(), problem: null };
    if (error instanceof SyntaxError || error instanceof z.ZodError) {
      return { state: emptyState(), problem: "unreadable" };
    }
    throw error;
  }
}

/** Includes ownership and permissions so a cached session cannot outlive a change in trust. */
export async function accessStateStamp(folder: string): Promise<string> {
  const stamp = async (path: string) => {
    try {
      const { ino, size, mode, uid, mtimeNs, ctimeNs } = await lstat(path, { bigint: true });
      return [ino, size, mode, uid, mtimeNs, ctimeNs].join(":");
    } catch (error) {
      if (isMissingPathError(error)) return "missing";
      throw error;
    }
  };
  const parent = await placeTrust(folder, "folder", WRITABLE_BY_OTHERS);
  return `${parent} ${await stamp(accessPlaces(folder).state)}`;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Locks across processes so two browsers cannot use the same pairing at once. */
export async function updateAccessState<T>(
  folder: string,
  change: (state: AccessState) => T,
): Promise<T> {
  const { state: path, programKey } = accessPlaces(folder);
  // Tightening permissions first would hide whether others had access to the key or sign-ins.
  const { problem } = await readAccessState(folder);
  const keyExposed =
    (await placeTrust(folder, "folder", ANY_ACCESS_BY_OTHERS)) === "loosened" &&
    (await placeTrust(programKey, "file", ANY_ACCESS_BY_OTHERS)) !== "missing";
  if (keyExposed) await rm(programKey, { force: true });
  await prepareAccessFolder(folder);
  if (keyExposed) await recordAccess(folder, { event: "key-replaced", reason: "loosened" });
  const release = await takeFileLock(
    {
      ...nodeFileSystem,
      describe: nodeFileSystem.describe!,
      writeTextExclusive: nodeFileSystem.writeTextExclusive!,
    },
    path,
    wait,
  );
  if (!release)
    throw new Error("Unable to save sign-ins: another update is in progress. Try again.");
  try {
    const state = problem === null ? (await readAccessState(folder)).state : emptyState();
    const result = change(state);
    await writeTextFileAtomic(path, `${JSON.stringify(state)}\n`, { tempMode: 0o600 });
    if (problem) await recordAccess(folder, { event: "browsers-signed-out", reason: problem });
    return result;
  } finally {
    await release();
  }
}
