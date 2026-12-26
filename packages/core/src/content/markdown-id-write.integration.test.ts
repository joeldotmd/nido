import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFile,
  chmod,
  chown,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { fileLockPath } from "../filesystem/file-lock.js";
import { createId } from "../utils/id.js";
import { writeMarkdownId } from "./markdown-id-write.js";
import { readNidoPageMetadata } from "./page-metadata.js";
import { ItemIdentityError } from "./types.js";

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-markdown-id-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function written(text: string | Uint8Array, name = "note.md") {
  const path = join(dir, name);
  await writeFile(path, text);
  const id = createId();
  const result = await writeMarkdownId(nodeFileSystem, path, id);
  return { path, id, result, after: await readFile(path, "utf8") };
}

describe("writing a Markdown ID into its frontmatter", () => {
  test("adds a frontmatter to a file without one, keeping the body's bytes", async () => {
    const body = "# Title\n\nBody text.\n";
    const { id, result, after } = await written(body);
    expect(result).toBe(true);
    expect(after).toBe(`---\nnido:\n  schema: nido.page.v1\n  id: ${id}\n---\n${body}`);
  });

  test("adds a nido block before the closing line, keeping the other keys as written", async () => {
    const { id, after } = await written("---\ntags: [idea]  # kept\n---\nA note.\n");
    expect(after).toBe(
      `---\ntags: [idea]  # kept\nnido:\n  schema: nido.page.v1\n  id: ${id}\n---\nA note.\n`,
    );
    expect((await written("---\n---\nEmpty frontmatter.\n")).result).toBe(true);
  });

  test("uses the file's CRLF line endings and keeps a leading BOM", async () => {
    const crlf = await written("---\r\ntitle: A\r\n---\r\nBody\r\n");
    expect(crlf.after).toBe(
      `---\r\ntitle: A\r\nnido:\r\n  schema: nido.page.v1\r\n  id: ${crlf.id}\r\n---\r\nBody\r\n`,
    );
    const bom = await written("\uFEFFBody\n", "bom.md");
    expect(bom.after.startsWith("\uFEFF---\n")).toBe(true);
    expect(readNidoPageMetadata(bom.after)?.id).toBe(bom.id);
  });

  test("replaces only an existing ID's characters", async () => {
    const old = createId();
    const text = `---\nnido:\n  schema: nido.page.v1\n  id: ${old}\n  role: resource\n---\nBody\n`;
    const { id, after } = await written(text);
    expect(after).toBe(text.replace(old, id));
  });

  test("keeps the file's mode", async () => {
    if (process.platform === "win32") return;
    const path = join(dir, "private.md");
    await writeFile(path, "Body\n");
    await chmod(path, 0o640);
    expect(await writeMarkdownId(nodeFileSystem, path, createId())).toBe(true);
    expect((await stat(path)).mode & 0o777).toBe(0o640);
  });

  // Giving a file to another account takes root.
  test.skipIf(process.getuid?.() !== 0)("keeps the file's owner and group", async () => {
    const path = join(dir, "shared.md");
    await writeFile(path, "Body\n");
    await chown(path, 1234, 5678);
    expect(await writeMarkdownId(nodeFileSystem, path, createId())).toBe(true);
    const after = await stat(path);
    expect([after.uid, after.gid]).toEqual([1234, 5678]);
  });

  test("leaves a read-only file alone, also when the account could write it", async () => {
    const path = join(dir, "read-only.md");
    await writeFile(path, "Body\n");
    await chmod(path, 0o444);
    // As root, the system would let Nido write the file. Only the mode says no.
    const fs = { ...nodeFileSystem, isWritable: async () => true };
    expect(await writeMarkdownId(fs, path, createId())).toBe(false);
    expect(await readFile(path, "utf8")).toBe("Body\n");
    expect((await stat(path)).mode & 0o777).toBe(0o444);
  });

  test("writes nothing when the frontmatter can't be edited safely", async () => {
    const cases = [
      "---\ntags: [unclosed\n---\nBody\n",
      "---\n- a list\n---\nBody\n",
      "---\nnido:\n  schema: nido.page.v1\n  id: not-a-uuid\n---\nBody\n",
      "---json\n{}\n---\nBody\n",
      "---\nno closing line\n",
    ];
    for (const [index, text] of cases.entries()) {
      const { result, after } = await written(text, `case-${index}.md`);
      expect(result).toBe(false);
      expect(after).toBe(text);
    }
    const latin1 = Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
    const { path, result } = await written(latin1, "latin1.md");
    expect(result).toBe(false);
    expect(new Uint8Array(await readFile(path))).toEqual(latin1);
  });

  test("refuses with item-changed when the file changes before the rename", async () => {
    const path = join(dir, "busy.md");
    await writeFile(path, "Body\n");
    const changing = {
      ...nodeFileSystem,
      async writeTextExclusive(tempPath: string, content: string) {
        await nodeFileSystem.writeTextExclusive(tempPath, content);
        // The temp file, not the lock taken around the swap.
        if (tempPath !== fileLockPath(path)) await appendFile(path, "Edited elsewhere.\n");
      },
    };
    const error = await writeMarkdownId(changing, path, createId()).catch((caught) => caught);
    expect(error).toBeInstanceOf(ItemIdentityError);
    expect(error).toMatchObject({ code: "item-changed" });
    expect(await readFile(path, "utf8")).toBe("Body\nEdited elsewhere.\n");
    expect(await readdir(dir)).toEqual(["busy.md"]);
  });
});
