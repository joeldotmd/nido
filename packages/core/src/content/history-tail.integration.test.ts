import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFile, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createId } from "../utils/id.js";
import { HISTORY_RELATIVE_PATH } from "./catalog-state.js";
import { openHistoryTail, type HistoryTail } from "./history-tail.js";

let root = "";
let historyPath = "";

function line(path: string): string {
  return `${JSON.stringify({
    schema: "nido.content-event.v1",
    eventId: createId(),
    timestamp: "2026-11-05T10:00:00.000Z",
    type: "created",
    path,
    confidence: "observed",
    source: "daemon",
  })}\n`;
}

/** The paths of the events read next; fails on a reset. */
async function readPaths(tail: HistoryTail): Promise<(string | undefined)[]> {
  const events = await tail.read();
  if (events === "reset") throw new Error("Expected events, got a reset");
  return events.map((event) => event.path);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "nido-history-tail-"));
  historyPath = join(root, HISTORY_RELATIVE_PATH);
  await mkdir(dirname(historyPath), { recursive: true });
  await writeFile(historyPath, line("before.md"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("following the content history", () => {
  test("reads only what was appended after it opened", async () => {
    const tail = await openHistoryTail(root);
    expect(await tail.read()).toEqual([]);
    await appendFile(historyPath, line("a.md") + line("b.md"));
    expect(await readPaths(tail)).toEqual(["a.md", "b.md"]);
    expect(await tail.read()).toEqual([]);
  });

  test("waits for a line still being written", async () => {
    const tail = await openHistoryTail(root);
    const full = line("half.md");
    await appendFile(historyPath, full.slice(0, 20));
    expect(await tail.read()).toEqual([]);
    await appendFile(historyPath, full.slice(20));
    expect(await readPaths(tail)).toEqual(["half.md"]);
  });

  test("skips lines that aren't events", async () => {
    const tail = await openHistoryTail(root);
    await appendFile(historyPath, "not json\n" + '{"schema":"other"}\n' + line("good.md"));
    expect(await readPaths(tail)).toEqual(["good.md"]);
  });

  test("starts over when the history is replaced", async () => {
    const tail = await openHistoryTail(root);
    const replacement = `${historyPath}.new`;
    await writeFile(replacement, line("one.md") + line("two.md") + line("three.md"));
    // Renamed over the history, as an atomic rewrite does, so it is a new file even if longer.
    await rename(replacement, historyPath);
    expect(await tail.read()).toBe("reset");
    await appendFile(historyPath, line("after.md"));
    expect(await readPaths(tail)).toEqual(["after.md"]);
  });

  test("goes on from a stored place, unless the history was replaced or cut short", async () => {
    const first = await openHistoryTail(root);
    const stored = first.place();
    await appendFile(historyPath, line("a.md"));
    const later = await openHistoryTail(root, stored);
    expect(await readPaths(later)).toEqual(["a.md"]);
    expect(await (await openHistoryTail(root, later.place())).read()).toEqual([]);

    await writeFile(historyPath, "");
    expect(await (await openHistoryTail(root, later.place())).read()).toBe("reset");
    await writeFile(`${historyPath}.new`, line("a.md").repeat(5));
    await rename(`${historyPath}.new`, historyPath);
    expect(await (await openHistoryTail(root, stored)).read()).toBe("reset");
  });

  test("starts with an empty history when there is none yet", async () => {
    await rm(historyPath);
    const tail = await openHistoryTail(root);
    expect(await tail.read()).toEqual([]);
    await writeFile(historyPath, line("first.md"));
    expect(await readPaths(tail)).toEqual(["first.md"]);
  });
});
