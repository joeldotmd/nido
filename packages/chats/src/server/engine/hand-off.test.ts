import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentStep } from "../acp/driver";
import { handOffPrompt, handOffSentence, handsOff, readsOnlyInside } from "./hand-off";

let root: string;
let folder: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "nido-chats-hand-off-")));
  folder = path.join(root, "chat");
  await mkdir(folder);
  await writeFile(path.join(folder, "transcript.md"), "# Chat\n");
  await writeFile(path.join(root, "secret.txt"), "secret\n");
});

afterEach(() => rm(root, { recursive: true, force: true }));

const read = (...paths: string[]): AgentStep => ({
  id: "toolu_1",
  title: "Read",
  kind: "read",
  status: "pending",
  locations: paths.map((each) => ({ path: each, line: 1 })),
  rawInput: {},
  rawOutput: null,
});

test("the prompt links the transcript first, then the sentence and the message", () => {
  const transcript = path.join(root, "nest", "chat one", "transcript.md");
  const prompt = handOffPrompt("What did I ask first?", transcript);
  // A file URL on every platform (`file:///C:/…` on Windows), with the space encoded.
  const uri = prompt[0]?.type === "resource_link" ? prompt[0].uri : "";
  expect(uri).toStartWith("file:///");
  expect(uri).toEndWith("/nest/chat%20one/transcript.md");
  expect(fileURLToPath(uri)).toBe(transcript);
  expect(prompt).toEqual([
    {
      type: "resource_link",
      uri,
      name: "transcript.md",
      mimeType: "text/markdown",
    },
    {
      type: "text",
      text: "This chat's earlier messages are in the linked file. Read it first, then answer the message below.\n\nWhat did I ask first?",
    },
  ]);
  expect(handOffSentence).toStartWith("This chat's earlier messages are in the linked file.");
});

test("only a new session that has seen no turn, in a chat with earlier turns, hands off", () => {
  const turns = [{ record: { id: "TURN-1" } }, { record: { id: "TURN-2" } }];
  expect(handsOff(turns, "TURN-2", "new", undefined)).toBe(true);
  expect(handsOff(turns, "TURN-2", "new", { syncedThrough: null })).toBe(true);
  // The chat's first message has nothing to read.
  expect(handsOff([{ record: { id: "TURN-1" } }], "TURN-1", "new", undefined)).toBe(false);
  expect(handsOff([], "TURN-1", "new", undefined)).toBe(false);
  // A session picked up again, or one that has seen a turn, already knows the chat.
  expect(handsOff(turns, "TURN-2", "resumed", { syncedThrough: null })).toBe(false);
  expect(handsOff(turns, "TURN-2", "loaded", { syncedThrough: null })).toBe(false);
  expect(handsOff(turns, "TURN-2", "new", { syncedThrough: "TURN-1" })).toBe(false);
});

test("a read of files inside the folder counts, and nothing else does", async () => {
  const transcript = path.join(folder, "transcript.md");
  expect(await readsOnlyInside(read(transcript), folder)).toBe(true);
  expect(await readsOnlyInside(read(path.join(root, "secret.txt")), folder)).toBe(false);
  expect(await readsOnlyInside(read(transcript, path.join(root, "secret.txt")), folder)).toBe(
    false,
  );
  expect(await readsOnlyInside(read(path.join(folder, "..", "secret.txt")), folder)).toBe(false);
  // A read that names no file, a relative path, a missing file, or a step that isn't a read.
  expect(await readsOnlyInside(read(), folder)).toBe(false);
  expect(await readsOnlyInside(read("transcript.md"), folder)).toBe(false);
  expect(await readsOnlyInside(read(path.join(folder, "missing.md")), folder)).toBe(false);
  expect(await readsOnlyInside({ ...read(transcript), kind: "edit" }, folder)).toBe(false);
});

test("a link in the folder to a file elsewhere doesn't count", async () => {
  const link = path.join(folder, "notes.md");
  await symlink(path.join(root, "secret.txt"), link);
  expect(await readsOnlyInside(read(link), folder)).toBe(false);
  // A folder next to it whose name starts the same isn't inside it.
  await mkdir(`${folder}-other`);
  await writeFile(path.join(`${folder}-other`, "a.md"), "a\n");
  expect(await readsOnlyInside(read(path.join(`${folder}-other`, "a.md")), folder)).toBe(false);
});
