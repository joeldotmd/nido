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
  await mkdir(path.join(home, "nests", "work", ".nido"), { recursive: true });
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

test("the host adds a file under a free name, shortened when needed, and never outside its Nest", async () => {
  const host = coreChatsHost(home, path.join(home, "state"));
  const add = (folder: string, name: string, text: string) =>
    host.addFile(
      nestId,
      folder,
      name,
      (async function* () {
        yield Buffer.from(text);
      })(),
    );
  expect(await add("sources/chat", "a.txt", "one")).toBe("sources/chat/a.txt");
  expect(await add("sources/chat", "a.txt", "two")).toBe("sources/chat/a (2).txt");
  const nest = path.join(home, "nests", "work");
  expect(await readFile(path.join(nest, "sources/chat/a (2).txt"), "utf8")).toBe("two");
  // 200 characters of 3 bytes each: too long for a file name.
  const long = await add("sources/chat", `${"照".repeat(200)}.png`, "photo");
  expect(path.basename(long)).toBe(`${"照".repeat(83)}.png`);
  expect(await readFile(path.join(nest, long), "utf8")).toBe("photo");
  await expect(add("../outside", "a.txt", "x")).rejects.toThrow("outside its Nest");
});
