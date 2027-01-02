import type { GitRunner } from "../../git/git-runner.js";
import { VersioningError } from "../versioning-errors.js";

const READ_TIMEOUT_MS = 10 * 60_000;
/** Contents are read in groups of about this size, so a long history doesn't fill the memory. */
const GROUP_BYTES = 16 * 1024 ** 2;

const NEWLINE = 0x0a;

/** IDs go to Git's standard input, never into its options. */
async function runBatch(
  git: GitRunner,
  gitDir: string,
  option: "--batch" | "--batch-check",
  ids: readonly string[],
): Promise<Buffer> {
  if (ids.length === 0) return Buffer.alloc(0);
  const input = `${ids.join("\n")}\n`;
  const run = { gitDir, input, timeoutMs: READ_TIMEOUT_MS };
  return (await git.run(["cat-file", option], run)).stdout;
}

/** `<id> <type> <size>`, or `<id> missing`. */
function parseHeader(line: string, gitDir: string): { id: string; size: number } {
  const [id = "", , size] = line.split(" ");
  if (size === undefined)
    throw new VersioningError("history-damaged", { path: gitDir, detail: line });
  return { id, size: Number(size) };
}

export async function readObjectSizes(
  git: GitRunner,
  gitDir: string,
  ids: Iterable<string>,
): Promise<Map<string, number>> {
  const output = await runBatch(git, gitDir, "--batch-check", [...new Set(ids)]);
  const lines = output.toString("utf8").split("\n").filter(Boolean);
  return new Map(lines.map((line) => parseHeader(line, gitDir)).map(({ id, size }) => [id, size]));
}

export async function readObjects(
  git: GitRunner,
  gitDir: string,
  ids: Iterable<string>,
): Promise<Map<string, Buffer>> {
  const output = await runBatch(git, gitDir, "--batch", [...new Set(ids)]);
  const contents = new Map<string, Buffer>();
  for (let at = 0; at < output.length;) {
    const lineEnd = output.indexOf(NEWLINE, at);
    const { id, size } = parseHeader(output.toString("utf8", at, lineEnd), gitDir);
    const end = lineEnd + 1 + size;
    contents.set(id, output.subarray(lineEnd + 1, end));
    at = end + 1;
  }
  return contents;
}

/** Splits objects into groups that are read one after the other. */
export function groupBySize(sizes: ReadonlyMap<string, number>): string[][] {
  const groups: string[][] = [];
  let room = 0;
  for (const [id, size] of sizes) {
    const group = groups.at(-1);
    if (group && size <= room) {
      group.push(id);
      room -= size;
    } else {
      groups.push([id]);
      room = GROUP_BYTES - size;
    }
  }
  return groups;
}
