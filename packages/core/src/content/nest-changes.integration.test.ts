import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFile,
  chmod,
  mkdir,
  mkdtemp,
  rename,
  rm,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildSampleHome, type SampleNest } from "../testing/sample-home.js";
import { canLockFolders, UNREADABLE_MODES } from "../testing/unreadable-folder.js";
import { createId } from "../utils/id.js";
import { refreshNestCatalog } from "./catalog.js";
import { HISTORY_RELATIVE_PATH } from "./catalog-state.js";
import type { NestChangeEvent } from "./content-contract.js";
import { watchNestChanges, type NestChangeFeed } from "./nest-changes.js";
import { moveToTrash } from "./trash.js";
import { restoreFromTrash } from "./trash-restore.js";
import { TRASH_RELATIVE_DIR } from "./trash-state.js";

const WAIT_MS = 3_000;

let dir = "";
let nest: SampleNest;
let feed: NestChangeFeed;
let events: NestChangeEvent[];

/** Waits until an event matching `expected` has arrived. */
async function seen(expected: Partial<NestChangeEvent>): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (
    !events.some((event) => Object.entries(expected).every(([k, v]) => Reflect.get(event, k) === v))
  ) {
    if (Date.now() > deadline) throw new Error(`not seen: ${JSON.stringify(expected)}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Waits for a quiet spell, then forgets what arrived so far. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  events = [];
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-nest-changes-"));
  nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
  await refreshNestCatalog(nest.path, { source: "startup" });
  events = [];
  feed = await watchNestChanges(nest.path, (event) => events.push(event), {
    debounceMs: 20,
    pollMs: 20,
  });
  await settle();
});

afterEach(async () => {
  feed.close();
  await rm(dir, { recursive: true, force: true });
});

describe("watching a Nest's changes", () => {
  test("reports the folder for a create, an edit and a delete", async () => {
    await writeFile(join(nest.path, "inbox/fresh.txt"), "Fresh\n");
    await seen({ type: "folder-changed", path: "inbox" });
    await settle();
    await writeFile(join(nest.path, "inbox/fresh.txt"), "Fresher\n");
    await seen({ type: "folder-changed", path: "inbox" });
    await settle();
    await rm(join(nest.path, "inbox/fresh.txt"));
    await seen({ type: "folder-changed", path: "inbox" });
  });

  test("reports a new folder on its own after its parent", async () => {
    await mkdir(join(nest.path, "inbox/new"));
    await writeFile(join(nest.path, "inbox/new/fresh.txt"), "Fresh\n");
    await seen({ type: "folder-changed", path: "inbox" });
    await seen({ type: "folder-changed", path: "inbox/new" });
  });

  test("adds the item's ID and the move from the history", async () => {
    const id = nest.pageIds["areas/notes"]!;
    await rename(join(nest.path, "areas/notes"), join(nest.path, "areas/journal"));
    await refreshNestCatalog(nest.path, { source: "daemon" });
    await seen({ type: "moved", id, fromPath: "areas/notes", path: "areas/journal" });
    await seen({ type: "folder-changed", path: "areas" });
    await seen({ type: "catalog-changed" });

    await writeFile(join(nest.path, "inbox/fresh.txt"), "Fresh\n");
    await refreshNestCatalog(nest.path, { source: "daemon" });
    await seen({ type: "item-changed", path: "inbox/fresh.txt" });
  });

  test("doesn't count an edit as a catalog change", async () => {
    await writeFile(join(nest.path, "resources/samples/notes.txt"), "Edited\n");
    await refreshNestCatalog(nest.path, { source: "daemon" });
    await seen({ type: "item-changed", path: "resources/samples/notes.txt" });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(events.filter((event) => event.type === "catalog-changed")).toEqual([]);
  });

  test("shows a move without history as changes to both folders", async () => {
    await rename(join(nest.path, "areas/notes"), join(nest.path, "inbox/notes"));
    await seen({ type: "folder-changed", path: "areas" });
    await seen({ type: "folder-changed", path: "inbox" });
    await settle();
    expect(events.filter((event) => event.type === "moved")).toEqual([]);
  });

  test("reads a history line only once it is finished", async () => {
    const line = JSON.stringify({
      schema: "nido.content-event.v1",
      eventId: createId(),
      timestamp: new Date().toISOString(),
      type: "deleted",
      path: "inbox/gone.txt",
      confidence: "observed",
      source: "daemon",
    });
    // The sample's history doesn't exist yet: the feed reads it from the start once it appears.
    const historyPath = join(nest.path, HISTORY_RELATIVE_PATH);
    await mkdir(dirname(historyPath), { recursive: true });
    await appendFile(historyPath, line.slice(0, 40));
    await settle();
    expect(events).toEqual([]);
    await appendFile(historyPath, `${line.slice(40)}\n`);
    await seen({ type: "deleted", path: "inbox/gone.txt" });
  });

  test("starts over when the history is cut", async () => {
    await writeFile(join(nest.path, "inbox/fresh.txt"), "Fresh\n");
    await refreshNestCatalog(nest.path, { source: "daemon" });
    await seen({ type: "item-changed", path: "inbox/fresh.txt" });
    await truncate(join(nest.path, HISTORY_RELATIVE_PATH), 0);
    await seen({ type: "reset" });
  });
});

describe.skipIf(!canLockFolders)("watching a Nest with a folder that can't be read", () => {
  for (const mode of UNREADABLE_MODES) {
    test(`starts, settles, and picks the folder up later (mode ${mode.toString(8).padStart(3, "0")})`, async () => {
      const locked = join(nest.path, "inbox/locked");
      feed.close();
      await mkdir(join(locked, "inside"), { recursive: true });
      await chmod(locked, mode);
      try {
        feed = await watchNestChanges(nest.path, (event) => events.push(event), {
          debounceMs: 20,
          pollMs: 20,
        });
        await settle();
        await writeFile(join(nest.path, "inbox/fresh.txt"), "Fresh\n");
        await seen({ type: "folder-changed", path: "inbox" });
        await settle();
        // Quiet again: the folder it can't watch doesn't keep it going.
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(events.filter((event) => event.type === "folder-changed")).toEqual([]);

        await chmod(locked, 0o755);
        await writeFile(join(nest.path, "inbox/unlocked.txt"), "Unlocked\n");
        await seen({ type: "folder-changed", path: "inbox/locked/inside" });
      } finally {
        await chmod(locked, 0o755);
      }
    });
  }
});

describe("watching the trash", () => {
  const byCli = { authority: "local-cli" } as const;
  const trashChanges = () => events.filter((event) => event.type === "trash-changed");

  test("reports a move to trash, a restore, a delete and a purge", async () => {
    const entry = await moveToTrash(nest.path, "inbox/quick-note.md", byCli);
    await seen({ type: "trash-changed" });
    await settle();
    await restoreFromTrash(nest.path, entry.id, byCli);
    await seen({ type: "trash-changed" });
    await settle();

    const deleted = await moveToTrash(nest.path, "inbox/quick-note.md", byCli);
    await moveToTrash(nest.path, "areas/notes", byCli);
    await settle();
    // A delete removes one entry's folder; a purge removes the trash folder.
    await rm(join(nest.path, TRASH_RELATIVE_DIR, deleted.id), { recursive: true });
    await seen({ type: "trash-changed" });
    await settle();
    await rm(join(nest.path, TRASH_RELATIVE_DIR), { recursive: true });
    await seen({ type: "trash-changed" });
  });

  test("doesn't report a change elsewhere in .nido or inside an entry", async () => {
    const entry = await moveToTrash(nest.path, "inbox/quick-note.md", byCli);
    await seen({ type: "trash-changed" });
    await settle();
    await writeFile(join(nest.path, ".nido", "notes.txt"), "Elsewhere\n");
    await writeFile(join(nest.path, TRASH_RELATIVE_DIR, entry.id, "extra.txt"), "Inside\n");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(trashChanges()).toEqual([]);
  });

  test("reads a trash folder that is a file as empty, then reports its first entry", async () => {
    await mkdir(join(nest.path, ".nido"), { recursive: true });
    await writeFile(join(nest.path, TRASH_RELATIVE_DIR), "Not a folder\n");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(trashChanges()).toEqual([]);
    await rm(join(nest.path, TRASH_RELATIVE_DIR));
    await mkdir(join(nest.path, TRASH_RELATIVE_DIR, createId()), { recursive: true });
    await seen({ type: "trash-changed" });
  });

  test("never reads a trash folder that links outside the Nest", async () => {
    const outside = join(dir, "outside");
    await mkdir(join(outside, createId()), { recursive: true });
    await mkdir(join(nest.path, ".nido"), { recursive: true });
    await symlink(outside, join(nest.path, TRASH_RELATIVE_DIR), "junction");
    await new Promise((resolve) => setTimeout(resolve, 300));
    await mkdir(join(outside, createId()));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(trashChanges()).toEqual([]);
  });
});
