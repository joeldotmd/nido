import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { writeTranscript } from "@nido/core";
import { turn } from "../index/test-transcripts";
import type { Transcript } from "./format";
import { readTranscript, transcriptRows } from "./read";
import { TranscriptFile } from "./transcript-file";

let nestRoot: string;

beforeEach(async () => {
  nestRoot = await mkdtemp(path.join(tmpdir(), "nido-chats-transcript-"));
});

afterEach(async () => {
  await rm(nestRoot, { recursive: true, force: true });
});

// The Chats service's port does the same: each write goes through Core's one transcript writer.
const ids: { id: string; created: boolean }[] = [];
const host = {
  ids,
  nestFolder: async () => nestRoot,
  async writeTranscript(_nestId: string, file: string, text: string) {
    const result = await writeTranscript(path.join(nestRoot, ...file.split("/")), text);
    this.ids.push(result);
    return result;
  },
};

test("every write goes through Core's writer, which keeps one `nido:` ID from the first", async () => {
  host.ids = [];
  const head = {
    id: "CONV-6f1c0a9be4d27c3a5b8e9f10",
    title: "Fix login redirect",
    folder: "~/code/shop-web",
    createdAt: "2026-12-01T14:02:11Z",
    archived: false,
  };
  const file = new TranscriptFile(host, "nest-1", { head, turns: [] });
  const record = { ...turn(1), status: "running" as const, endedAt: null };

  await file.begin({ record, agentName: "Claude Code", message: "Why does it loop?" });
  await file.step(record.id, [
    { kind: "reply-text", text: "Reading first." },
    { kind: "step", title: "Read `src/login.ts`" },
  ]);
  const { status, endedAt, stopReason, context, cost, files } = turn(1);
  await file.end(record.id, { status, endedAt, stopReason, context, cost, files }, [
    { kind: "reply-text", text: "Fixed." },
  ]);

  expect(host.ids.map(({ created }) => created)).toEqual([true, false, false]);
  expect(new Set(host.ids.map(({ id }) => id)).size).toBe(1);

  const text = await readFile(
    path.join(nestRoot, "sources/conversations/nido-chats/2026", head.id, "transcript.md"),
    "utf8",
  );
  expect(text).toStartWith(`---\nnido:\n  schema: nido.page.v1\n  id: ${host.ids[0]?.id}\n`);
  const read = readTranscript(text);
  expect(read).toEqual(file.transcript);
  expect(read.turns.map(transcriptRows)).toEqual(file.transcript.turns.map(transcriptRows));
});

test("keeps the new path when a file moves between writes, even if a write is queued", async () => {
  const head = {
    id: "CONV-6f1c0a9be4d27c3a5b8e9f10",
    title: "Fix login redirect",
    folder: "~/code/shop-web",
    createdAt: "2026-12-01T14:02:11Z",
    archived: false,
  };
  const file = new TranscriptFile(host, "nest-1", { head, turns: [] });
  const onDisk = path.join(nestRoot, ...file.path.split("/"));
  const record = { ...turn(1), status: "running" as const, endedAt: null };
  const step = (text: string) => file.step(record.id, [{ kind: "reply-text", text }]);
  const move = async (from: string, to: string) =>
    writeFile(onDisk, (await readFile(onDisk, "utf8")).replace(from, to));
  const paths = (transcript: Transcript) =>
    transcript.turns.flatMap(({ rows }) =>
      rows.flatMap((row) => (row.kind === "message" ? (row.files ?? []) : [])),
    );
  const attachments = file.path.replace("transcript.md", "attachments");
  const files = [{ name: "a.txt", kind: "file" as const, size: 1, path: `${attachments}/a.txt` }];
  await file.begin({ record, agentName: "Claude Code", message: "Read it", files });

  // The new name is the same length, so the transcript size stays the same.
  await move("attachments/a.txt", "attachments/b.txt");
  await file.followFiles();
  expect(paths(file.transcript)).toMatchObject([{ path: `${attachments}/b.txt` }]);
  await step("One");
  await step("Two");
  await move("attachments/b.txt", "attachments/c.txt");
  // The queued write copies the rows before followFiles reads the new path.
  await Promise.all([file.followFiles(), step("Three")]);
  const read = readTranscript(await readFile(onDisk, "utf8"));
  expect(paths(read)).toMatchObject([{ path: `${attachments}/c.txt` }]);
  expect(read.turns[0]?.rows).toEqual(file.transcript.turns[0]!.rows);

  // Start another turn to cache the first turn's Markdown before moving its attachment.
  await file.end(record.id, turn(1));
  const next = { ...turn(2), status: "running" as const, endedAt: null };
  await file.begin({ record: next, agentName: "Claude Code", message: "Go on" });
  await move("attachments/c.txt", "attachments/d.txt");
  await file.step(next.id, [{ kind: "reply-text", text: "Four" }]);
  const later = readTranscript(await readFile(onDisk, "utf8"));
  expect(paths(later)).toMatchObject([{ path: `${attachments}/d.txt` }]);
});
