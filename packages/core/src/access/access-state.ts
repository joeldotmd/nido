import { rm } from "node:fs/promises";
import { z } from "zod";
import {
  accessFileStamp,
  readAccessFile,
  WRITABLE_BY_OTHERS,
  withAccessFileLock,
  type AccessFileProblem,
} from "./access-file.js";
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
  problem: AccessFileProblem | null;
};

const emptyState = (): AccessState => ({
  version: 1,
  unusedLimitMs: DEFAULT_UNUSED_LIMIT_MS,
  sessions: [],
  pairings: [],
});

/** Treats an untrusted file or parent folder as a sign-out, even if the JSON looks valid. */
export async function readAccessState(folder: string): Promise<AccessStateRead> {
  const { saved, problem } = await readAccessFile(
    folder,
    accessPlaces(folder).state,
    AccessStateSchema,
  );
  return { state: saved ?? emptyState(), problem };
}

/** Includes ownership and permissions so a cached session cannot outlive a change in trust. */
export function accessStateStamp(folder: string): Promise<string> {
  return accessFileStamp(folder, accessPlaces(folder).state);
}

/** Locks across processes so two browsers cannot use the same pairing at once. */
export async function updateAccessState<T>(
  folder: string,
  change: (state: AccessState) => T,
): Promise<T> {
  const { state: path, programKey, connections } = accessPlaces(folder);
  // Tightening permissions first would hide whether others could change sign-ins or
  // connected apps, or read the program key.
  const { problem } = await readAccessState(folder);
  const keyExposed =
    (await placeTrust(folder, "folder", ANY_ACCESS_BY_OTHERS)) === "loosened" &&
    (await placeTrust(programKey, "file", ANY_ACCESS_BY_OTHERS)) !== "missing";
  const appsExposed =
    (await placeTrust(folder, "folder", WRITABLE_BY_OTHERS)) === "loosened" &&
    (await placeTrust(connections, "file", WRITABLE_BY_OTHERS)) !== "missing";
  if (keyExposed) await rm(programKey, { force: true });
  if (appsExposed) await rm(connections, { force: true });
  await prepareAccessFolder(folder);
  if (keyExposed) await recordAccess(folder, { event: "key-replaced", reason: "loosened" });
  if (appsExposed) await recordAccess(folder, { event: "apps-removed", reason: "loosened" });
  return withAccessFileLock(path, "sign-ins", async (save) => {
    const state = problem === null ? (await readAccessState(folder)).state : emptyState();
    const result = change(state);
    await save(state);
    if (problem) await recordAccess(folder, { event: "browsers-signed-out", reason: problem });
    return result;
  });
}
