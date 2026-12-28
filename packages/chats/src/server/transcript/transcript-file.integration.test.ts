import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { writeTranscript } from "@nido/core";
import { turn } from "../index/test-transcripts";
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
