import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createId } from "@nido/core";
import { monitorHome } from "./runtime.js";
import { keepWordIndexes, wordIndexLaunch, type WordIndexKeeper } from "./word-index.js";

const FAKE_UPDATE = join(import.meta.dir, "testing", "fake-word-index-update.ts");

let base: string;
let log: string;
let keeper: WordIndexKeeper | undefined;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "nido-word-index-keeper-"));
  log = join(base, "log.txt");
});

afterEach(async () => {
  await keeper?.stop();
  keeper = undefined;
  await rm(base, { recursive: true, force: true });
});

async function waitFor(isReady: () => Promise<boolean>): Promise<void> {
  const until = Date.now() + 4000;
  while (!(await isReady())) {
    if (Date.now() > until) throw new Error("Timed out waiting for the word index update.");
    await new Promise((done) => setTimeout(done, 20));
  }
}

const lines = async () =>
  existsSync(log) ? (await readFile(log, "utf8")).split("\n").filter(Boolean) : [];

const fake = (mode: "end" | "hang") => ({
  command: [process.execPath, FAKE_UPDATE, log, mode],
  quietMs: 20,
  betweenUpdatesMs: 50,
});

describe("keepWordIndexes", () => {
  test("batches changes and queues a second update for changes during the first", async () => {
    keeper = keepWordIndexes(fake("end"));
    keeper.changed("a");
    keeper.changed("b");
    await waitFor(async () => (await lines()).length > 0);
    keeper.changed("b");
    await waitFor(async () => (await lines()).filter((line) => line === "end").length === 2);
    expect(await lines()).toEqual(["start a b", "end", "start b", "end"]);
  });

  test("stops the active update promptly and ignores later changes", async () => {
    keeper = keepWordIndexes(fake("hang"));
    keeper.changed("a");
    await waitFor(async () => (await lines()).length > 0);
    const stoppedAt = performance.now();
    await keeper.stop();
    expect(performance.now() - stoppedAt).toBeLessThan(900);
    keeper.changed("a");
    await new Promise((done) => setTimeout(done, 150));
    expect(await lines()).toEqual(["start a"]);
  });
});

test("the monitor indexes Nests and repositories at startup and picks up new repositories on later checks", async () => {
  const home = join(base, "home");
  const nest = join(home, "nests", "sample");
  const id = createId();
  await mkdir(join(home, ".nido"), { recursive: true });
  await mkdir(join(nest, ".nido"), { recursive: true });
  await writeFile(
    join(home, ".nido", "home.json"),
    JSON.stringify({ version: 1, nests: [{ id, slug: "sample", path: "nests/sample" }] }),
  );
  await writeFile(
    join(nest, ".nido", "nest.json"),
    JSON.stringify({ version: 1, id, displayName: "Sample", purpose: "personal" }),
  );
  await writeFile(join(nest, "beans.txt"), "Plant the beans in May.");
  const written = new Date(Date.now() - 60_000);
  await utimes(join(nest, "beans.txt"), written, written);

  const addRepository = async (name: string) => {
    const folder = join(home, "repos", name);
    await mkdir(folder, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: folder });
  };
  await addRepository("shop");

  let stop = false;
  const monitoring = monitorHome({
    homePath: home,
    stateFolder: join(base, "state"),
    releaseLock: async () => undefined,
    integrityIntervalMs: 200,
    wordIndex: { ...wordIndexLaunch(home), quietMs: 0, betweenUpdatesMs: 50 },
    yieldWhen: async () => (stop ? "paused" : null),
  });
  try {
    const search = join(home, ".nido", "search");
    const indexes = async () => {
      const names = existsSync(search) ? await readdir(search, { recursive: true }) : [];
      return names.filter((name) => name.endsWith(".v1.sqlite"));
    };
    const repositories = async () => (await indexes()).filter((name) => name.includes("repo-"));
    await waitFor(async () => (await indexes()).some((name) => name.includes(id)));
    await waitFor(async () => (await repositories()).length === 1);
    // The monitor doesn't watch repositories. Only a periodic check can find one added now.
    await addRepository("tools");
    await waitFor(async () => (await repositories()).length === 2);
  } finally {
    stop = true;
    await monitoring;
  }
});
