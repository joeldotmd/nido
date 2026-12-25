import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chatsStatePlaces, type ChatsStatePlaces } from "@nido/core";
import type { ChatIndex } from "./chat-index";
import { openChatIndex } from "./open";
import type { IndexedTranscript } from "./records";
import { transcript, turn } from "./test-transcripts";

const nestId = "nest-1";

let folder: string;
let places: ChatsStatePlaces;
let opened: ChatIndex[];

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "nido-chat-index-"));
  places = chatsStatePlaces(folder);
  opened = [];
});

afterEach(async () => {
  for (const index of opened) index.close();
  await rm(folder, { recursive: true, force: true });
});

async function open(transcripts: IndexedTranscript[]) {
  let reads = 0;
  const result = await openChatIndex(places, nestId, async () => {
    reads += 1;
    return transcripts;
  });
  opened.push(result.index);
  return { ...result, reads };
}

/**
 * Every row of every table, with every column, read straight from the file. A table with a hidden
 * rowid has it compared too.
 */
function dump(): Record<string, unknown[]> {
  const db = new Database(places.nestIndex(nestId), { readonly: true });
  try {
    const tables = db
      .query<{ name: string; wr: number }, []>(
        "SELECT name, wr FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all();
    return Object.fromEntries(
      tables.map(({ name, wr }) => [
        name,
        db.query(`SELECT ${wr ? "" : "rowid, "}* FROM ${name} ORDER BY 1, 2`).all(),
      ]),
    );
  } finally {
    db.close();
  }
}

describe("openChatIndex", () => {
  test("makes the index in the Nest's place in the Chats state folder", async () => {
    const { rebuilt, reads } = await open([transcript(1, 1)]);
    expect(rebuilt).toBe(true);
    expect(reads).toBe(1);
    expect(places.nestIndex(nestId)).toBe(path.join(folder, "nests", nestId, "index.sqlite"));
    expect(existsSync(places.nestIndex(nestId))).toBe(true);
  });

  test("a deleted index is rebuilt the same, row IDs included", async () => {
    const final = [
      transcript(1, 3),
      transcript(2, 0, {
        turns: [
          { record: turn(1, { agent: "codex" }), rows: ["message", "step", "record"] },
          { record: turn(2, { status: "interrupted", endedAt: null }), rows: ["message"] },
        ],
      }),
      transcript(3, 2, { archived: true }),
    ];
    const { index } = await open([]);
    // As the engine does: each transcript indexed after each write, the chats taking turns.
    index.indexTranscript(transcript(3, 1));
    index.indexTranscript(transcript(1, 1));
    index.indexTranscript(transcript(1, 2));
    index.indexTranscript(transcript(2, 0, { turns: final[1]?.turns.slice(0, 1) }));
    for (const chat of [...final].reverse()) index.indexTranscript(chat);
    const before = dump();
    index.close();
    opened = [];

    await rm(places.nestIndex(nestId));
    const reopened = await open(final);

    expect(reopened.rebuilt).toBe(true);
    expect(dump()).toEqual(before);
    expect((before.rows ?? []).map((row) => (row as { id: string }).id)).toContain(
      `${turn(2).id}:0`,
    );
    expect(reopened.index.listChats({ archived: true })).toHaveLength(3);
  });

  test("an index that is there is opened, not rebuilt", async () => {
    const first = await open([transcript(1, 1)]);
    first.index.close();
    opened = [];

    const second = await open([transcript(2, 1)]);
    expect(second.rebuilt).toBe(false);
    expect(second.reads).toBe(0);
    expect(second.index.listChats().map(({ title }) => title)).toEqual(["Chat 1"]);
  });

  test("a file that isn't a database is rebuilt", async () => {
    await open([]).then(({ index }) => index.close());
    opened = [];
    await writeFile(places.nestIndex(nestId), "not a database, just text");

    const { rebuilt, index } = await open([transcript(1, 1)]);
    expect(rebuilt).toBe(true);
    expect(index.listChats()).toHaveLength(1);
  });

  test("a locked index is left alone, not rebuilt", async () => {
    await open([transcript(1, 1)]).then(({ index }) => index.close());
    opened = [];
    const holder = new Database(places.nestIndex(nestId));
    try {
      holder.run("BEGIN EXCLUSIVE");
      holder.run("DELETE FROM chats");
      await expect(open([])).rejects.toThrow();
      holder.run("ROLLBACK");
    } finally {
      holder.close();
    }

    const { rebuilt, index } = await open([]);
    expect(rebuilt).toBe(false);
    expect(index.listChats().map(({ title }) => title)).toEqual(["Chat 1"]);
  });

  test("a rebuild cut short leaves a file the next open rebuilds", async () => {
    function* cutShort() {
      yield transcript(1, 1);
      throw new Error("Stopped half-way.");
    }
    await expect(openChatIndex(places, nestId, async () => cutShort())).rejects.toThrow(
      "Stopped half-way.",
    );
    expect(existsSync(places.nestIndex(nestId))).toBe(true);

    const { rebuilt, index } = await open([transcript(2, 1)]);
    expect(rebuilt).toBe(true);
    expect(index.listChats().map(({ title }) => title)).toEqual(["Chat 2"]);
  });

  test("an index of another version is rebuilt", async () => {
    await open([]).then(({ index }) => index.close());
    opened = [];
    const db = new Database(places.nestIndex(nestId));
    db.run("PRAGMA user_version = 99");
    db.close();

    const { rebuilt, index } = await open([transcript(1, 1)]);
    expect(rebuilt).toBe(true);
    expect(index.listChats()).toHaveLength(1);
  });
});
