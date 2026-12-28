import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { writeTextFileAtomic } from "../filesystem/atomic-write.js";
import { isMissingPathError } from "../filesystem/file-errors.js";
import {
  accessPlaces,
  ANY_ACCESS_BY_OTHERS,
  placeTrust,
  prepareAccessFolder,
} from "./access-places.js";
import { recordAccess } from "./access-record.js";
import { updateAccessState } from "./access-state.js";
import { createSecret, hashSecret, secretMatches } from "./access-secrets.js";

const KEY_SHAPE = /^[\w-]{43}$/;

/** Creates the key if missing and replaces it if another account may have had access. */
export async function readProgramKey(folder: string): Promise<string> {
  const { programKey: path } = accessPlaces(folder);
  if ((await placeTrust(folder, "folder", ANY_ACCESS_BY_OTHERS)) === "loosened") {
    // Fixing the folder permissions here would hide whether others could change sign-ins.
    await updateAccessState(folder, () => undefined);
    return writeProgramKey(folder);
  }
  const file = await placeTrust(path, "file", ANY_ACCESS_BY_OTHERS);
  let reason: "loosened" | "unreadable" | null = null;
  if (file === "loosened") reason = "loosened";
  else if (file === "trusted") {
    const key = await readFile(path, "utf8").then(
      (text) => text.trim(),
      (error: unknown) => {
        if (isMissingPathError(error)) return "";
        throw error;
      },
    );
    if (KEY_SHAPE.test(key)) return key;
    reason = "unreadable";
  }
  const key = await writeProgramKey(folder);
  if (reason) await recordAccess(folder, { event: "key-replaced", reason });
  return key;
}

async function writeProgramKey(folder: string): Promise<string> {
  const key = createSecret();
  await prepareAccessFolder(folder);
  await writeTextFileAtomic(accessPlaces(folder).programKey, `${key}\n`, { tempMode: 0o600 });
  return key;
}

/** Prove that the API and CLI share a key without sending it over HTTP. */
export async function proveProgramKey(folder: string, challenge: string): Promise<string> {
  const key = await readProgramKey(folder);
  return createHmac("sha256", key).update(`nido-sign-ins:${challenge}`).digest("base64url");
}

/** Rechecks file permissions on each request so a running API notices an exposed key. */
export async function isProgramKey(folder: string, given: string): Promise<boolean> {
  return secretMatches(given, hashSecret(await readProgramKey(folder)));
}
