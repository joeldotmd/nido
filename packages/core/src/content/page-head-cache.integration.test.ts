import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, readlinkSync, renameSync } from "node:fs";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { createNidoPageDocument } from "./page-metadata.js";
import { createPageHeadCache, readPageHead } from "./page-head-cache.js";

const ID = "01900000-0000-7000-8000-000000000001";
const OTHER_ID = "01900000-0000-7000-8000-000000000002";
let dir = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-page-head-"));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function details(path: string) {
  const found = await nodeFileSystem.describe(path);
  if (!found) throw new Error(`Missing ${path}`);
  return found;
}

async function headOf(name: string, content: string) {
  const path = join(dir, name);
  await writeFile(path, content);
  return readPageHead(path, await details(path), nodeFileSystem);
}

describe("reading a Page head", () => {
  test("reads the ID and role, and stops at the closing line", async () => {
    const page = createNidoPageDocument(ID, `# Big\n\n${"text\n".repeat(50_000)}`, {
      role: "area",
    });
    expect(await headOf("page.md", page)).toEqual({
      id: ID,
      role: "area",
      title: null,
      issue: null,
      collectionLayout: null,
    });
  });

  test("closes the file before returning, so it can be replaced right away", async () => {
    const path = join(dir, "replaced.md");
    const replacement = join(dir, "replacement.md");
    await writeFile(replacement, "new");

    await headOf("replaced.md", createNidoPageDocument(ID, "text\n".repeat(50_000)));

    // Both checks are synchronous, so a close still on its way can't finish first.
    if (existsSync("/proc/self/fd")) {
      const open = readdirSync("/proc/self/fd").filter((fd) => {
        try {
          return readlinkSync(`/proc/self/fd/${fd}`) === path;
        } catch {
          return false;
        }
      });
      expect(open).toEqual([]);
    }
    // Windows refuses this rename while the file is open.
    renameSync(replacement, path);
    expect(readFileSync(path, "utf8")).toBe("new");
  });

  test("reads frontmatter after a leading BOM, streamed or read whole", async () => {
    const page = `\uFEFF${createNidoPageDocument(ID, "Body\n")}`;
    expect((await headOf("bom.md", page)).id).toBe(ID);
    const path = join(dir, "bom.md");
    const { readByteChunks: _streamed, ...whole } = nodeFileSystem;
    expect((await readPageHead(path, await details(path), whole)).id).toBe(ID);
  });

  test("gives nothing for Markdown without a nido block", async () => {
    const none = { id: null, role: null, title: null, issue: null, collectionLayout: null };
    expect(await headOf("plain.md", "# Plain\n")).toEqual(none);
    expect(await headOf("empty.md", "---\n---\nBody\n")).toEqual(none);
    expect(await headOf("tags.md", "---\ntags: [idea]\n---\n")).toEqual(none);
  });

  test("reports an invalid nido block instead of throwing", async () => {
    const head = await headOf("broken.md", "---\nnido:\n  id: not-a-uuid\n---\n");
    expect(head).toMatchObject({ id: null, role: null });
    expect(head.issue).toStartWith("Unable to read this page's metadata: ");
  });

  test("reads the title beside the nido block", async () => {
    const page = `---\ntitle: Kanban Board\n${createNidoPageDocument(ID).slice(4)}`;
    expect(await headOf("titled.md", page)).toEqual({
      id: ID,
      role: null,
      title: "Kanban Board",
      issue: null,
      collectionLayout: null,
    });
    expect((await headOf("title-only.md", "---\ntitle: Notes\n---\n")).title).toBe("Notes");
    expect((await headOf("year.md", "---\ntitle: 1.0\n---\n")).title).toBe("1.0");
  });

  test("keeps the title when the nido block is invalid, and has none when the YAML is", async () => {
    const broken = await headOf("titled-broken.md", "---\ntitle: Plan\nnido:\n  id: x\n---\n");
    expect(broken.title).toBe("Plan");
    expect(broken.issue).toStartWith("Unable to read this page's metadata: ");
    const yaml = await headOf("bad-yaml.md", "---\ntitle: [Plan\n---\n");
    expect(yaml.title).toBeNull();
    expect(yaml.issue).toStartWith("Unable to read this page's metadata: ");
  });

  test("gives a Collection's first view's layout, even when its ID isn't valid", async () => {
    const page = (more: string) => `---\nnido:\n  schema: nido.page.v1\n${more}---\n`;
    const layoutOf = async (more: string) =>
      (await headOf("collection.md", page(more))).collectionLayout;
    const views = (...lines: string[]) =>
      `  collection:\n    views:\n${lines.map((line) => `      - ${line}\n`).join("")}`;
    expect(
      await layoutOf(views("{name: Board, layout: board}", "{name: All, layout: table}")),
    ).toBe("board");
    expect(await layoutOf(views("{name: All, layout: list}"))).toBe("list");
    // One with no views yet is a table, and so is one with none Core can read.
    expect(await layoutOf("  collection:\n")).toBe("table");
    expect(await layoutOf("  collection:\n    views: []\n")).toBe("table");
    expect(await layoutOf(views("{name: Shelf, layout: shelf}"))).toBe("table");
    // A view Core can't read isn't shown, so the first is the next one.
    expect(
      await layoutOf(views("{name: Shelf, layout: shelf}", "{name: Board, layout: board}")),
    ).toBe("board");
    expect(await layoutOf("  fields: {}\n")).toBeNull();
    const broken = await headOf("broken.md", page("  id: x\n  collection: {}\n"));
    expect(broken.collectionLayout).toBe("table");
    expect(broken.issue).toStartWith("Unable to read this page's metadata: ");
  });

  test("reports frontmatter that doesn't end within 64 KiB", async () => {
    const head = await headOf("long.md", `---\nnote: "${"x".repeat(70_000)}"\n---\n`);
    expect(head.issue).toBe(
      "Unable to read this page's metadata: its frontmatter doesn't end within the first 64 KiB.",
    );
  });

  test("uses the cache while the size and modified time stay the same", async () => {
    const path = join(dir, "cached.md");
    const time = new Date("2026-01-01T00:00:00Z");
    const cache = createPageHeadCache();
    const write = async (id: string) => {
      await writeFile(path, createNidoPageDocument(id));
      await utimes(path, time, time);
      return readPageHead(path, await details(path), nodeFileSystem, cache);
    };

    await write(ID);
    // Same size and time, another ID: the cached head comes back.
    expect((await write(OTHER_ID)).id).toBe(ID);
    expect((await readPageHead(path, await details(path), nodeFileSystem)).id).toBe(OTHER_ID);
  });

  test("reads a head again when it was read under 2s after its file changed", async () => {
    const path = join(dir, "young.md");
    const time = new Date("2026-01-01T00:00:00Z");
    const cache = createPageHeadCache();
    const write = async (id: string, readAfterMs: number) => {
      await writeFile(path, createNidoPageDocument(id));
      await utimes(path, time, time);
      const now = () => time.getTime() + readAfterMs;
      return readPageHead(path, await details(path), nodeFileSystem, cache, now);
    };

    await write(ID, 500);
    // Same size and time, but the first read was too soon to trust: the edit shows.
    expect((await write(OTHER_ID, 500)).id).toBe(OTHER_ID);
    expect((await write(ID, 3_000)).id).toBe(ID);
    // Read 3s after the change, the head is trusted and the cache answers.
    expect((await write(OTHER_ID, 3_000)).id).toBe(ID);
  });

  test("judges a head's stamp by when its read started, not when it ended", async () => {
    const path = join(dir, "slow.md");
    const time = new Date("2026-01-01T00:00:00Z");
    const cache = createPageHeadCache();
    let clock = 0;
    // The read starts 1.9s after the change and ends 2.5s after it.
    const slow = {
      ...nodeFileSystem,
      async *readByteChunks(path: string) {
        clock = time.getTime() + 2_500;
        yield* nodeFileSystem.readByteChunks!(path);
      },
    };
    const write = async (id: string) => {
      await writeFile(path, createNidoPageDocument(id));
      await utimes(path, time, time);
      clock = time.getTime() + 1_900;
      return readPageHead(path, await details(path), slow, cache, () => clock);
    };

    await write(ID);
    // A same-size write in the same tick, after the bytes were read: the edit shows.
    expect((await write(OTHER_ID)).id).toBe(OTHER_ID);
  });
});
