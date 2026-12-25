import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmod,
  chown,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureItemId } from "../content/item-identity.js";
import { refreshNestCatalog } from "../content/catalog.js";
import { readNidoPageMetadata } from "../content/page-metadata.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { buildSampleHome } from "../testing/sample-home.js";
import { writeTranscript } from "./transcript-write.js";

const TEXT = "---\ntype: conversation\ntitle: Fix login redirect\n---\n\n# Fix login redirect\n";
const LATER = `${TEXT}\n## User\n\nWhy does the login redirect loop?\n`;

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-transcript-write-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const transcriptAt = () => join(dir, "sources/conversations/nido-chats/2026/CONV-1/transcript.md");

/** Writes a transcript the writer made, with `text` after its `nido:` block. */
async function existing(text = TEXT) {
  const path = transcriptAt();
  const { id } = await writeTranscript(path, text);
  return { path, id, bytes: await readFile(path) };
}

describe("writing a chat's transcript", () => {
  test("makes a new file with its nido: block first, keeping every other character", async () => {
    const path = transcriptAt();

    const result = await writeTranscript(path, TEXT);

    expect(result.created).toBe(true);
    const written = await readFile(path, "utf8");
    expect(written).toBe(
      `---\nnido:\n  schema: nido.page.v1\n  id: ${result.id}\n${TEXT.slice("---\n".length)}`,
    );
    expect(readNidoPageMetadata(written)?.id).toBe(result.id);
    expect(await readdir(join(path, ".."))).toEqual(["transcript.md"]);
  });

  test("gives text without frontmatter one, with the text's line endings", async () => {
    const path = transcriptAt();

    const { id } = await writeTranscript(path, "# Chat\r\n");

    expect(await readFile(path, "utf8")).toBe(
      `---\r\nnido:\r\n  schema: nido.page.v1\r\n  id: ${id}\r\n---\r\n# Chat\r\n`,
    );
  });

  test("is never rewritten by Core when first opened", async () => {
    const nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
    const relative = "sources/conversations/nido-chats/2026/CONV-1/transcript.md";
    const { id } = await writeTranscript(join(nest.path, relative), TEXT);
    const before = await readFile(join(nest.path, relative));

    expect(await ensureItemId(nest.path, relative)).toEqual({
      id,
      created: false,
      store: "frontmatter",
    });
    expect(await readFile(join(nest.path, relative))).toEqual(before);
  });

  test("shows in the catalog as one change to the transcript, with its ID", async () => {
    const nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
    const relative = "sources/conversations/nido-chats/2026/CONV-1/transcript.md";
    await refreshNestCatalog(nest.path, { source: "startup" });
    const changes = async () =>
      (await refreshNestCatalog(nest.path, { source: "daemon" })).events
        .filter((event) => event.path?.startsWith("sources/"))
        .map(({ type, path, id }) => ({ type, path, id }));

    const { id } = await writeTranscript(join(nest.path, relative), TEXT);
    expect(await changes()).toContainEqual({ type: "created", path: relative, id });

    await writeTranscript(join(nest.path, relative), LATER);
    expect(await changes()).toEqual([{ type: "updated", path: relative, id }]);
  });

  test("keeps the ID and a BOM on a later write", async () => {
    const { path, id, bytes } = await existing();
    await writeFile(path, Buffer.concat([Buffer.from("﻿"), bytes]));

    const result = await writeTranscript(path, LATER);

    expect(result).toEqual({ id, created: false });
    const written = await readFile(path, "utf8");
    expect(written.startsWith("﻿---\nnido:\n")).toBe(true);
    expect(readNidoPageMetadata(written.slice(1))?.id).toBe(id);
    expect(written.endsWith(LATER.slice("---\n".length))).toBe(true);
  });

  test.skipIf(process.platform === "win32")("keeps the mode on a later write", async () => {
    const { path } = await existing();
    await chmod(path, 0o640);

    await writeTranscript(path, LATER);

    expect((await stat(path)).mode & 0o7777).toBe(0o640);
  });

  // Giving a file to another account takes root.
  test.skipIf(process.getuid?.() !== 0)("keeps the owner and group on a later write", async () => {
    const { path, id } = await existing();
    await chown(path, 1234, 5678);

    await writeTranscript(path, LATER);

    const after = await stat(path);
    expect([after.uid, after.gid]).toEqual([1234, 5678]);
    expect(readNidoPageMetadata(await readFile(path, "utf8"))?.id).toBe(id);
  });

  test("leaves the old file whole when a write stops half-way", async () => {
    const { path, bytes } = await existing();
    const crashing = {
      ...nodeFileSystem,
      rename: () => Promise.reject(new Error("The process stopped")),
    };

    await expect(writeTranscript(path, LATER, crashing)).rejects.toThrow("The process stopped");

    expect(await readFile(path)).toEqual(bytes);
    expect(await readdir(join(path, ".."))).toEqual(["transcript.md"]);
  });

  test("makes no file when its first write stops half-way", async () => {
    const path = transcriptAt();
    const crashing = {
      ...nodeFileSystem,
      linkExclusive: () => Promise.reject(new Error("The process stopped")),
    };

    await expect(writeTranscript(path, TEXT, crashing)).rejects.toThrow("The process stopped");

    expect(await readdir(join(path, ".."))).toEqual([]);
  });

  test("renames the first write in where the file system has no hard links", async () => {
    const path = transcriptAt();
    const noLinks = {
      ...nodeFileSystem,
      linkExclusive: () => Promise.reject(Object.assign(new Error("No links"), { code: "EPERM" })),
    };

    const { id } = await writeTranscript(path, TEXT, noLinks);

    expect(readNidoPageMetadata(await readFile(path, "utf8"))?.id).toBe(id);
    expect(await readdir(join(path, ".."))).toEqual(["transcript.md"]);
  });

  test("refuses with changed when a file appears during the first write", async () => {
    const path = transcriptAt();
    const racing = {
      ...nodeFileSystem,
      async syncFile(tempPath: string) {
        await nodeFileSystem.syncFile(tempPath);
        await writeFile(path, "someone else's\n");
      },
    };

    await expect(writeTranscript(path, TEXT, racing)).rejects.toMatchObject({ code: "changed" });

    expect(await readFile(path, "utf8")).toBe("someone else's\n");
    expect(await readdir(join(path, ".."))).toEqual(["transcript.md"]);
  });

  test("refuses text with its own nido: block, writing nothing", async () => {
    const path = transcriptAt();
    const own = "---\nnido:\n  id: mine\n---\n";

    await expect(writeTranscript(path, own)).rejects.toMatchObject({ code: "invalid-text" });

    await expect(stat(path)).rejects.toMatchObject({ code: "ENOENT" });
  });

  test("refuses a file without a nido: block, leaving it alone", async () => {
    const path = transcriptAt();
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, TEXT);

    await expect(writeTranscript(path, LATER)).rejects.toMatchObject({ code: "no-id" });

    expect(await readFile(path, "utf8")).toBe(TEXT);
  });

  test("refuses a folder at the path", async () => {
    const path = transcriptAt();
    await mkdir(path, { recursive: true });

    await expect(writeTranscript(path, TEXT)).rejects.toMatchObject({ code: "not-a-file" });
  });

  test("refuses a read-only transcript, leaving it alone", async () => {
    const { path, bytes } = await existing();
    await chmod(path, 0o444);

    await expect(writeTranscript(path, LATER)).rejects.toMatchObject({ code: "read-only" });

    expect(await readFile(path)).toEqual(bytes);
  });
});
