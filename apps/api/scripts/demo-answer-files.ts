import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const ANSWERS_FILE = "demo-answers.json";
export const CHATS_FILE = "chats-answers.json";
export const RAW_FOLDER = "raw";

/** What one run recorded: the Nest's answers, the Chats answers, and the raw files by name. */
export type Recorded = { answers: unknown; chats: unknown; raw: Map<string, Buffer> };

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Writes `recorded` into `folder`, replacing the raw files there. */
export async function writeRecorded(folder: string, { answers, chats, raw }: Recorded) {
  await rm(join(folder, RAW_FOLDER), { recursive: true, force: true });
  await mkdir(join(folder, RAW_FOLDER), { recursive: true });
  await writeFile(join(folder, ANSWERS_FILE), json(answers));
  await writeFile(join(folder, CHATS_FILE), json(chats));
  for (const [name, bytes] of raw) await writeFile(join(folder, RAW_FOLDER, name), bytes);
}

/** The names of the files that differ between the `fresh` folder and the `committed` one. */
export async function differences(fresh: string, committed: string): Promise<string[]> {
  const read = (base: string, name: string) => readFile(join(base, name)).catch(() => null);
  const names = async (base: string) =>
    (await readdir(join(base, RAW_FOLDER)).catch(() => [])).map((name) => `${RAW_FOLDER}/${name}`);
  const all = new Set([
    ANSWERS_FILE,
    CHATS_FILE,
    ...(await names(fresh)),
    ...(await names(committed)),
  ]);
  const changed: string[] = [];
  for (const name of all) {
    const [ours, theirs] = [await read(fresh, name), await read(committed, name)];
    if (!ours || !theirs || !ours.equals(theirs)) changed.push(name);
  }
  return changed;
}
