import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { coreChatsHost } from "./host";

const nestId = Bun.randomUUIDv7();
let home: string;

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "nido-chats-host-"));
  await mkdir(path.join(home, ".nido"), { recursive: true });
  await mkdir(path.join(home, "nests", "work"), { recursive: true });
  await writeFile(
    path.join(home, ".nido", "home.json"),
    JSON.stringify({ version: 1, nests: [{ id: nestId, slug: "work", path: "nests/work" }] }),
  );
});

afterEach(() => rm(home, { recursive: true, force: true }));

test("the host finds a Nest's folder by its ID, and throws for an ID no Nest has", async () => {
  const host = coreChatsHost(home, path.join(home, "state"));
  expect(await host.nestFolder(nestId)).toBe(path.join(home, "nests", "work"));
  await expect(host.nestFolder(Bun.randomUUIDv7())).rejects.toThrow("No Nest has ID");
});

test("the host writes a transcript inside its Nest, and never outside it", async () => {
  const host = coreChatsHost(home, path.join(home, "state"));
  await host.writeTranscript(nestId, "sources/chat/transcript.md", "# Chat\n");
  const written = await readFile(
    path.join(home, "nests", "work", "sources/chat/transcript.md"),
    "utf8",
  );
  expect(written).toEndWith("# Chat\n");
  await expect(host.writeTranscript(nestId, "../outside.md", "x")).rejects.toThrow(
    "outside its Nest",
  );
});
