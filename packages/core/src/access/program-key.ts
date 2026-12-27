import { readFile } from "node:fs/promises";
import { writeTextFileAtomic } from "../filesystem/atomic-write.js";
import { isMissingPathError } from "../filesystem/file-errors.js";
import { accessPlaces, placeTrust, prepareAccessFolder } from "./access-places.js";
import { recordAccess } from "./access-record.js";
import { createSecret, hashSecret, secretMatches } from "./access-secrets.js";

const ANY_ACCESS_BY_OTHERS = 0o077;
const KEY_SHAPE = /^[\w-]{43}$/;

/** Creates the key if missing and replaces it if another account may have had access. */
export async function readProgramKey(folder: string): Promise<string> {
  const { programKey: path } = accessPlaces(folder);
  const file = await placeTrust(path, "file", ANY_ACCESS_BY_OTHERS);
  const parent = await placeTrust(folder, "folder", ANY_ACCESS_BY_OTHERS);
  let reason: "loosened" | "unreadable" | null = null;
  if (file === "loosened" || (file !== "missing" && parent === "loosened")) reason = "loosened";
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
  const key = createSecret();
  await prepareAccessFolder(folder);
  await writeTextFileAtomic(path, `${key}\n`, { tempMode: 0o600 });
  if (reason) await recordAccess(folder, { event: "key-replaced", reason });
  return key;
}

/** Rechecks file permissions on each request so a running API notices an exposed key. */
export async function isProgramKey(folder: string, given: string): Promise<boolean> {
  return secretMatches(given, hashSecret(await readProgramKey(folder)));
}
