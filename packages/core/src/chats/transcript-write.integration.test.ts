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
import { ReplaceFileError, replaceFileText } from "../filesystem/replace-file.js";
import { buildSampleHome } from "../testing/sample-home.js";
import { parseFrontmatter } from "../utils/frontmatter.js";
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

/** The transcript's text from its `nido:` block's end: what Chats wrote, then the kept fields. */
const afterNido = (written: string) => written.slice(written.indexOf("\ntype: ") + 1);

/**
 * Saves `lines` as a field the way a field save does: reads the file, adds them at the end of its
 * frontmatter, and replaces the bytes it read, again from the start when the file changed.
 * `meanwhile` runs once, between the read and the write.
 */
async function saveField(path: string, lines: string, meanwhile = async () => {}) {
  for (let left = meanwhile; ;) {
    const read = await readFile(path);
    const text = read.toString("utf8");
    const closing = text.indexOf("\n---\n") + 1;
    await left();
    left = async () => {};
    try {
      await replaceFileText(
        nodeFileSystem,
        path,
        text.slice(0, closing) + lines + text.slice(closing),
        read,
      );
      return;
    } catch (error) {
      if (!(error instanceof ReplaceFileError && error.code === "changed")) throw error;
    }
  }
}

describe("a chat's own fields", () => {
  const FIELDS = "status: Waiting # on review\ntags:\n  - work\n  - login\n";

  test("are kept as written when Chats writes the next message", async () => {
    const { path, id } = await existing();
    await saveField(path, FIELDS);

    await writeTranscript(path, LATER);

    const written = await readFile(path, "utf8");
    expect(readNidoPageMetadata(written)?.id).toBe(id);
    expect(afterNido(written)).toBe(
      `type: conversation\ntitle: Fix login redirect\n${FIELDS}${LATER.slice(LATER.indexOf("---\n\n"))}`,
    );
  });

  test("defined under nido: stay with their values", async () => {
    const { path, bytes } = await existing();
    const text = bytes.toString("utf8");
    const defined = text.replace("  id: ", "  fields:\n    status:\n      type: status\n  id: ");
    await writeFile(path, defined.replace("title: Fix", "status: Done\ntitle: Fix"));

    await writeTranscript(path, LATER);

    const written = await readFile(path, "utf8");
    expect(written.startsWith(defined.slice(0, defined.indexOf("type: ")))).toBe(true);
    expect(parseFrontmatter(written).data).toMatchObject({
      nido: { fields: { status: { type: "status" } } },
      status: "Done",
      title: "Fix login redirect",
    });
  });

  test("never hold Chats' own: Chats' text says what they are, and which are left out", async () => {
    const { path } = await existing();
    await saveField(path, "archived: true\nprovider: other\nstatus: Done\n");

    await writeTranscript(path, LATER.replace("title: Fix", "title: Fixed"));

    const data = parseFrontmatter(await readFile(path, "utf8")).data;
    expect(data).toMatchObject({ title: "Fixed login redirect", status: "Done" });
    expect(data).not.toHaveProperty("archived");
    expect(data).not.toHaveProperty("provider");
  });

  test("saved while a message is written, after the message's read, are kept with it", async () => {
    const { path } = await existing();
    let reads = 0;
    const fs = {
      ...nodeFileSystem,
      readBytes: async (at: string) => {
        const bytes = await nodeFileSystem.readBytes(at);
        if (at === path && reads++ === 0) await saveField(path, "status: Done\n");
        return bytes;
      },
    };

    await writeTranscript(path, LATER, fs);

    const written = await readFile(path, "utf8");
    expect(parseFrontmatter(written).data).toMatchObject({ status: "Done" });
    expect(written.endsWith(LATER.slice(LATER.indexOf("---\n\n")))).toBe(true);
  });

  test("saved while a message is written, before the message's write, are kept with it", async () => {
    const { path } = await existing();

    await saveField(path, "status: Done\n", async () => {
      await writeTranscript(path, LATER);
    });

    const written = await readFile(path, "utf8");
    expect(parseFrontmatter(written).data).toMatchObject({ status: "Done" });
    expect(written.endsWith(LATER.slice(LATER.indexOf("---\n\n")))).toBe(true);
  });

  test("that need another field to be read, or span lines, are kept as written", async () => {
    for (const fields of [
      "start: &d 2027-01-15\ndue: *d\n",
      "base: &b {a: 1}\nplan:\n  <<: *b\n  c: 2\n",
      "base: &b {x: 1, y: 2}\n<<: *b\n",
      "? place\n: Lisbon\n",
      "note: |+\n  One.\n\n  Two.\n\nstatus: Done\n",
    ]) {
      const { path, bytes } = await existing();
      await saveField(path, fields);
      const before = parseFrontmatter(await readFile(path, "utf8")).data;

      await writeTranscript(path, LATER);
      await writeTranscript(path, LATER);

      const written = await readFile(path, "utf8");
      expect(written).toContain(`title: Fix login redirect\n${fields}---\n`);
      expect(parseFrontmatter(written).data).toEqual(before);
      await writeFile(path, bytes);
    }
  });

  test("whose text has lines that look like comments or are blank are kept, wherever they are", async () => {
    const { path, bytes } = await existing();
    // Waiting for the disk at each of these many saves is slow on a busy machine.
    const quick = { ...nodeFileSystem, async syncFile() {} };
    const text = bytes.toString("utf8");
    const nido = text.slice("---\n".length, text.indexOf("type: "));
    const own = "type: conversation\ntitle: |\n  Fix login\n  # Own\n";
    const values = [
      '"Waiting, see\n  #45"',
      "'Waiting, see\n\n  #45'",
      "|\n  One\n  # Next",
      "|\n  # Only",
      "|2\n    # In\n  One\n  # Next",
      "|-\n  One\n\n  # Next",
      "|+\n  One\n  # Next\n\n",
      ">\n  One\n  # Next\n",
      ">+\n  One\n\n",
      "\n  - |\n    One\n    # Next",
      "\n- 'One\n  # Next'",
      "[One,\n  Two # Kept\n  # Kept too\n  ]",
    ];
    for (const value of values) {
      const note = `note: ${value}\n`;
      for (const fields of [
        `${nido}${own}${note}`,
        `${nido}${note}${own}`,
        `${note}${nido}${own}`,
        // The comment is under Chats' own fields on disk, and under the note once it's written.
        `${nido}${note}${own}\n# After\nstatus: Done\n`,
        `${note}${nido}  # Indented\n${own}`,
        `\n${nido}${note}# After\n${own}# Last\n`,
      ]) {
        await writeFile(path, `---\n${fields}---\n`);
        const before = parseFrontmatter(await readFile(path, "utf8")).data;

        await writeTranscript(path, LATER, quick);

        const written = await readFile(path, "utf8");
        expect(parseFrontmatter(written).data).toEqual({ ...before, title: "Fix login redirect" });
        for (const [comment] of fields.matchAll(/# (?:After|Last|Indented|Kept too|Kept)$/gmu)) {
          expect(written).toContain(`${comment}\n`);
        }
        await writeTranscript(path, LATER, quick);
        expect(await readFile(path, "utf8")).toBe(written);
      }
    }
  });

  test("keep the comments written around them, wherever they are", async () => {
    const { path, bytes } = await existing();
    await writeFile(
      path,
      bytes
        .toString("utf8")
        .replace("---\n", "---\n# First line\n")
        .replace("title: ", "# Above the title\ntitle: ")
        .replace(
          "\n---\n",
          "\n# What's left to do\n\nstatus: Waiting\ntags:\n# Kinds\n- web\n  # Phones\n- ios\n# Last line\n---\n",
        ),
    );

    await writeTranscript(path, LATER);
    await writeTranscript(path, LATER);

    const written = await readFile(path, "utf8");
    expect(written.startsWith("---\n# First line\nnido:\n")).toBe(true);
    expect(written).toContain(
      "\ntype: conversation\ntitle: Fix login redirect\n# Above the title\n# What's left to do\n\nstatus: Waiting\ntags:\n# Kinds\n- web\n  # Phones\n- ios\n# Last line\n---\n",
    );
  });

  test("that can't be told apart on disk stop the write, leaving the file alone", async () => {
    const { path, bytes } = await existing();
    const text = bytes.toString("utf8");
    // An alias to a value Chats rewrites can't be kept as written.
    const tangled = text
      .replace("title: Fix login redirect", "title: &t Fix login redirect")
      .replace("\n---\n", "\nsame: *t\n---\n");
    await writeFile(path, tangled);

    await expect(writeTranscript(path, LATER)).rejects.toMatchObject({ code: "invalid-text" });

    expect(await readFile(path, "utf8")).toBe(tangled);
  });
});
