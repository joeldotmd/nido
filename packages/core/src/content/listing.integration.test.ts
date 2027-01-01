import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { buildSampleHome, type SampleNest } from "../testing/sample-home.js";
import { createId } from "../utils/id.js";
import { identifyNonPageContent } from "./content-identity.js";
import type { ItemListing } from "./content-contract.js";
import { DEFAULT_HIDDEN_RULES } from "./hidden-rules.js";
import { ENTRY_READS, entryReadLimits } from "./entry-reads.js";
import { ensureItemId } from "./item-identity.js";
import { saveItemIdentityRecord } from "./item-identity-records.js";
import { readNestCatalog } from "./catalog-items.js";
import { findItemByPath } from "./item-lookup.js";
import { listItems } from "./listing.js";
import { findItemsByName } from "./name-search.js";
import { pageFolders } from "./page-folders.js";
import { createPageHeadCache } from "./page-head-cache.js";
import { listPagesByFolder } from "./pages.js";
import { listContent } from "./traversal.js";
import { moveToTrash } from "./trash.js";

let dir = "";
let nest: SampleNest;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-listing-"));
  nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const item = (listing: ItemListing, name: string) => {
  const found = listing.items.find((entry) => entry.name === name);
  if (!found) throw new Error(`No item named ${name}`);
  return found;
};

describe("listing items", () => {
  test("keeps pages in the list on permission errors but fails on I/O errors", async () => {
    const nestRoot = join(dir, "locked-pages");
    await mkdir(join(nestRoot, ".nido"), { recursive: true });
    await mkdir(join(nestRoot, "plans/locked"), { recursive: true });
    const locked = ["plans/locked.md", "plans/locked/page.md"].map((path) => join(nestRoot, path));
    for (const path of [...locked, join(nestRoot, "plans/page.md")])
      await writeFile(path, "---\ntitle: Garden\n---\n");
    const listing = (code: string) =>
      listItems(nestRoot, "plans", {
        fs: {
          ...nodeFileSystem,
          readByteChunks: (path) => {
            if (locked.includes(path)) throw Object.assign(new Error("locked"), { code });
            return nodeFileSystem.readByteChunks(path);
          },
        },
      });
    const { parent, items } = await listing("EACCES");
    expect(parent.title).toBe("Garden");
    expect(items.map(({ name, kind, title, id }) => ({ name, kind, title, id }))).toEqual([
      { name: "locked", kind: "page", title: "Locked", id: null },
      { name: "locked.md", kind: "page", title: null, id: null },
    ]);
    const failed = await listing("EIO").catch((error: unknown) => error);
    expect(failed).toMatchObject({ code: "EIO" });
  });

  test("lists the folder itself and each item with its details", async () => {
    const listing = await listItems(nest.path, "resources/samples");

    expect(listing.parent).toMatchObject({ kind: "container", path: "resources/samples" });
    const { createdAt, ...notes } = item(listing, "notes.txt");
    expect(notes).toEqual({
      kind: "file",
      name: "notes.txt",
      title: null,
      path: "resources/samples/notes.txt",
      id: null,
      role: null,
      size: 12,
      modifiedAt: "2026-01-01T00:00:00.000Z",
      mediaType: "text/plain",
      modes: ["source"],
      preview: "text",
      canContain: false,
      repository: null,
      hidden: { gitIgnored: false, revealedBy: null },
      issues: [],
    });
    // Only when the file system records it.
    expect(createdAt === null || !Number.isNaN(Date.parse(createdAt))).toBe(true);
    expect(item(listing, "sample.png")).toMatchObject({ mediaType: "image/png", preview: "image" });
  });

  test("leaves out what the rules hide, and the peek reveals it", async () => {
    const listing = await listItems(nest.path, "resources/samples");
    expect(listing.items.map((entry) => entry.name)).not.toContain(".env");
    expect(listing.hiddenCount).toBe(1);

    const peek = await listItems(nest.path, "resources/samples", {
      hidden: { ...DEFAULT_HIDDEN_RULES, showHidden: true },
    });
    expect(item(peek, ".env").hidden).toEqual({ gitIgnored: false, revealedBy: "dotfile" });
    expect(peek.hiddenCount).toBe(0);
  });

  test("the peek with the include flags shows .nido and a repository's .git as revealed", async () => {
    const peek = { hidden: { ...DEFAULT_HIDDEN_RULES, showHidden: true } };
    const flags = { includeSystem: true, includeRepositoryInternal: true };
    const implementation = { gitIgnored: false, revealedBy: "implementation" } as const;
    expect(item(await listItems(nest.path, ".", { ...peek, ...flags }), ".nido").hidden).toEqual(
      implementation,
    );
    expect(
      item(await listItems(nest.path, "code/app", { ...peek, ...flags }), ".git").hidden,
    ).toEqual(implementation);
    // Never Git-ignored for that, even where a repository's .gitignore names it.
    const repo = join(nest.path, "code", "app");
    await mkdir(join(repo, ".nido"), { recursive: true });
    await writeFile(
      join(repo, ".gitignore"),
      `${await readFile(join(repo, ".gitignore"), "utf8")}\n.nido/\n`,
    );
    expect(
      item(await listItems(nest.path, "code/app", { ...peek, ...flags }), ".nido").hidden,
    ).toEqual(implementation);
    // A Page folder in there shows its page.md during the peek, as anywhere else.
    await mkdir(join(nest.path, ".nido", "p"), { recursive: true });
    await writeFile(join(nest.path, ".nido", "p", "page.md"), "# P\n");
    const page = await listItems(nest.path, ".nido/p", { ...peek, ...flags });
    expect(page.items.map((entry) => entry.name)).toEqual(["page.md"]);
    // So is what's inside them.
    const inside = await listItems(nest.path, ".nido", { ...peek, ...flags });
    expect(inside.items.length).toBeGreaterThan(0);
    for (const entry of inside.items) expect(entry.hidden).toEqual(implementation);
    // Without the peek and the flags they stay out.
    const plain = await listItems(nest.path, ".");
    expect(plain.items.map((entry) => entry.name)).not.toContain(".nido");
  });

  test("reads Page IDs and roles from the frontmatter, and reports invalid metadata", async () => {
    const listing = await listItems(nest.path, "resources");

    expect(item(listing, "syntax-tour")).toMatchObject({
      kind: "page",
      pageRepresentation: "page-container",
      id: nest.pageIds["resources/syntax-tour"],
      role: "resource",
      size: null,
      canContain: true,
    });
    expect(item(listing, "manual-page")).toMatchObject({ id: null, role: null, issues: [] });
    const broken = item(listing, "broken-metadata");
    expect(broken).toMatchObject({ id: null, role: null });
    expect(broken.issues).toEqual([
      {
        code: "invalid-page-metadata",
        message: "Unable to read this page's metadata: its ID isn't valid.",
      },
    ]);
  });

  test("gives a Page folder a title, and a plain Markdown file none", async () => {
    const root = join(dir, "titles");
    const write = async (path: string, text: string) => {
      await mkdir(join(root, path, ".."), { recursive: true });
      await writeFile(join(root, path), text);
    };
    await write("kanban-board/page.md", "---\ntitle: My Board\n---\nText\n");
    await write("trip-plan/page.md", "Text\n");
    await write("v1.2-plan/page.md", "---\nnido:\n  id: not-a-uuid\n---\n");
    await write("meeting-notes.md", "---\ntitle: Meeting Notes\n---\nText\n");
    await write("plain-notes.md", "Text\n");
    await write("notes.txt", "Text\n");

    const titles = Object.fromEntries(
      (await listItems(root, ".")).items.map((entry) => [entry.name, entry.title]),
    );
    expect(titles).toEqual({
      "kanban-board": "My Board",
      "trip-plan": "Trip Plan",
      "v1.2-plan": "V1.2 Plan",
      "meeting-notes.md": null,
      "plain-notes.md": null,
      "notes.txt": null,
    });
    // Reading never writes the title it made.
    expect(await readFile(join(root, "trip-plan", "page.md"), "utf8")).toBe("Text\n");
  });

  test("gives a Markdown file in a Collection's folder a title, as any item there", async () => {
    const root = join(dir, "collection-titles");
    const write = async (path: string, text: string) => {
      await mkdir(join(root, path, ".."), { recursive: true });
      await writeFile(join(root, path), text);
    };
    const nidoBlock = (more = "") => `nido:\n  schema: nido.page.v1\n  id: ${createId()}\n${more}`;
    await write(
      "tasks/page.md",
      `---\n${nidoBlock("  collection:\n    fields:\n      due: {type: date}\n")}---\n# Tasks\n`,
    );
    await write("tasks/fix-login.md", `---\ntitle: Fix login\n${nidoBlock()}---\nText\n`);
    // A file Nido didn't make is an item too.
    await write("tasks/write-the-docs.md", "Text\n");
    await write("tasks/2027.md", "---\ntitle: 2027.10\n---\nText\n");
    await write("tasks/release/page.md", "---\ntitle: The release\n---\nText\n");
    await write("tasks/notes.txt", "Text\n");
    // Outside a Collection, a one-file page still has no title.
    await write("notes/page.md", "Text\n");
    await write("notes/meeting.md", "---\ntitle: Meeting\n---\nText\n");
    await write("loose.md", "---\ntitle: Loose\n---\nText\n");

    const titles = async (path: string) =>
      Object.fromEntries(
        (await listItems(root, path)).items.map((entry) => [entry.name, entry.title]),
      );
    expect(await titles("tasks")).toEqual({
      "fix-login.md": "Fix login",
      "write-the-docs.md": "Write The Docs",
      "2027.md": "2027.10",
      release: "The release",
      "notes.txt": null,
    });
    expect(await titles("notes")).toEqual({ "meeting.md": null });
    expect((await titles("."))["loose.md"]).toBeNull();
    // Looked up alone, as a tab or the breadcrumb does.
    expect((await findItemByPath(root, "tasks/write-the-docs.md")).title).toBe("Write The Docs");
    expect((await findItemByPath(root, "notes/meeting.md")).title).toBeNull();
    // Reading never writes the title it made.
    expect(await readFile(join(root, "tasks", "write-the-docs.md"), "utf8")).toBe("Text\n");
  });

  test("an item's title follows its folder becoming a Collection, with the same head cache", async () => {
    const root = join(dir, "becomes-collection");
    await mkdir(join(root, "ideas"), { recursive: true });
    await writeFile(join(root, "ideas", "page.md"), "# Ideas\n");
    await writeFile(join(root, "ideas", "garden-shed.md"), "Text\n");
    const headCache = createPageHeadCache();
    const title = async () =>
      (await listItems(root, "ideas", { headCache })).items[0]?.title ?? null;
    expect(await title()).toBeNull();
    await writeFile(
      join(root, "ideas", "page.md"),
      `---\nnido:\n  schema: nido.page.v1\n  id: ${createId()}\n  collection: {}\n---\n# Ideas\n`,
    );
    expect(await title()).toBe("Garden Shed");
  });

  test("a Collection's item has its first view's layout, which follows the file", async () => {
    const root = join(dir, "first-view");
    await mkdir(join(root, "tasks"), { recursive: true });
    await mkdir(join(root, "notes"), { recursive: true });
    const block = `nido:\n  schema: nido.page.v1\n  id: ${createId()}\n  collection:\n    views:\n`;
    const board = "      - {name: Board, layout: board}\n";
    const list = "      - {name: Everything, layout: list}\n";
    const page = join(root, "tasks", "page.md");
    await writeFile(page, `---\n${block}${board}${list}---\n# Tasks\n`);
    await writeFile(join(root, "notes", "page.md"), "# Notes\n");
    // A Markdown file never shows as a Collection, whatever it says.
    await writeFile(join(root, "loose.md"), `---\n${block}${board}---\nText\n`);
    const headCache = createPageHeadCache();
    const layouts = async () =>
      Object.fromEntries(
        (await listItems(root, ".", { headCache })).items.map((entry) => [
          entry.name,
          entry.collectionLayout,
        ]),
      );
    expect(await layouts()).toEqual({ tasks: "board", notes: undefined, "loose.md": undefined });
    await writeFile(page, `---\n${block}${list}${board}---\n# Tasks\n`);
    expect((await layouts()).tasks).toBe("list");
    expect((await findItemByPath(root, "tasks")).collectionLayout).toBe("list");
  });

  test("lists symlinks and references without following them", async () => {
    const listing = await listItems(nest.path, "resources");

    expect(item(listing, "syntax-tour-link")).toMatchObject({
      kind: "symlink",
      canContain: false,
      modes: ["preview"],
      preview: "card",
    });
    expect(item(listing, "health.nido-ref")).toMatchObject({ kind: "reference", preview: "card" });
  });

  test("marks Git repositories and lists standalone Markdown as Pages", async () => {
    expect(item(await listItems(nest.path, "code"), "app").repository).toEqual({ kind: "git" });
    expect(item(await listItems(nest.path, "inbox"), "quick-note.md")).toMatchObject({
      kind: "page",
      pageRepresentation: "standalone-markdown",
      mediaType: "text/markdown",
      canContain: false,
    });
  });

  test("lists a Page folder's contents without its page.md", async () => {
    const listing = await listItems(nest.path, "resources/syntax-tour");
    expect(listing.parent).toMatchObject({ kind: "page", role: "resource" });
    expect(listing.items.map((entry) => entry.name)).not.toContain("page.md");
  });

  test("sorts by the sort order", async () => {
    const listing = await listItems(nest.path, "resources/samples", {
      sortOrder: { by: "size", direction: "descending", folders: "first" },
    });
    expect(listing.items[0]?.name).toBe("oversized.bin");
  });

  test("takes other items' IDs from the active identity records, and follows new ones", async () => {
    const before = await listItems(nest.path, "resources/samples");
    const { record } = await identifyNonPageContent(nest.path, "resources/samples/sample.pdf");
    const listing = await listItems(nest.path, "resources/samples");
    expect(item(listing, "sample.pdf").id).toBe(record.id);
    expect(listing.revision).not.toBe(before.revision);
  });

  test("takes IDs from the item records, a Page's record winning over the frontmatter", async () => {
    const link = await ensureItemId(nest.path, "resources/syntax-tour-link");
    const recorded = {
      schema: "nido.item-identity.v1" as const,
      id: createId(),
      kind: "page" as const,
      path: "resources/notes",
      status: "active" as const,
    };
    await saveItemIdentityRecord(nest.path, recorded);
    const listing = await listItems(nest.path, "resources");
    expect(item(listing, "syntax-tour-link").id).toBe(link.id);
    expect(item(listing, "notes").id).toBe(recorded.id);
  });

  test("lists a copy without the ID another path owns, with a duplicate-id issue", async () => {
    const id = nest.pageIds["resources/syntax-tour"]!;
    const plain = await listItems(nest.path, "resources");
    expect(item(plain, "syntax-tour-copy").id).toBe(id);

    const idMap = new Map([[id, "resources/syntax-tour"]]);
    const listing = await listItems(nest.path, "resources", { idMap });
    expect(item(listing, "syntax-tour").id).toBe(id);
    expect(item(listing, "syntax-tour-copy")).toMatchObject({
      id: null,
      issues: [{ code: "duplicate-id" }],
    });
  });

  test("changes the revision when a Page's page.md changes, and keeps it otherwise", async () => {
    const cache = createPageHeadCache();
    const before = await listItems(nest.path, "areas", { headCache: cache });
    expect((await listItems(nest.path, "areas", { headCache: cache })).revision).toBe(
      before.revision,
    );

    await writeFile(join(nest.path, "areas/notes/page.md"), "# Notes, edited\n");
    const after = await listItems(nest.path, "areas", { headCache: cache });
    expect(after.revision).not.toBe(before.revision);
    expect(item(after, "notes").id).toBeNull();
  });

  test("lists inside .nido and .git only when asked, with every ID null", async () => {
    await expect(listItems(nest.path, ".nido")).rejects.toMatchObject({ code: "not-found" });
    await expect(listItems(nest.path, "code/app/.git")).rejects.toMatchObject({
      code: "not-found",
    });
    await ensureItemId(nest.path, "inbox/quick-note.md");
    await writeFile(
      join(nest.path, ".nido", "copy.md"),
      await readFile(join(nest.path, "inbox", "quick-note.md")),
    );

    const nido = await listItems(nest.path, ".nido", { includeSystem: true });
    expect(nido.parent).toMatchObject({ path: ".nido", id: null });
    expect(item(nido, "copy.md")).toMatchObject({ kind: "page", id: null, issues: [] });
    await expect(
      listItems(nest.path, "code/app/.git", { includeSystem: true }),
    ).rejects.toMatchObject({ code: "not-found" });
    const git = await listItems(nest.path, "code/app/.git", { includeRepositoryInternal: true });
    expect(item(git, "HEAD")).toMatchObject({ kind: "file", id: null });
  });

  test("refuses anything that isn't a folder", async () => {
    await expect(listItems(nest.path, "inbox/quick-note.md")).rejects.toMatchObject({
      code: "not-traversable",
    });
    await expect(listItems(nest.path, "missing")).rejects.toMatchObject({ code: "not-found" });
  });
});

describe("reading folder entries concurrently", () => {
  const COUNT = 200;
  let root = "";
  let folder = "";
  const nameOf = (n: number) => `note-${String(n).padStart(3, "0")}.txt`;

  /** Creates a Nest with 20 files in `notes` and returns its root path. */
  async function nestOf(name: string): Promise<string> {
    const nestRoot = join(dir, name);
    await mkdir(join(nestRoot, ".nido"), { recursive: true });
    await mkdir(join(nestRoot, "notes"));
    for (let n = 0; n < 20; n++) await writeFile(join(nestRoot, "notes", nameOf(n)), "Text\n");
    return nestRoot;
  }

  beforeAll(async () => {
    root = join(dir, "large-folder");
    folder = join(root, "notes");
    await mkdir(join(root, ".nido"), { recursive: true });
    await mkdir(folder);
    for (let n = 0; n < COUNT; n++) await writeFile(join(folder, nameOf(n)), "Text\n");
  });

  test("preserves name order and the listing revision when reads finish out of order", async () => {
    let asked = 0;
    const fs = {
      ...nodeFileSystem,
      describe: async (path: string) => {
        // Each group of four answers in reverse.
        if (path.endsWith(".txt")) await Bun.sleep(3 - (asked++ % 4));
        return nodeFileSystem.describe(path);
      },
    };
    const names = Array.from({ length: COUNT }, (_, n) => nameOf(n));
    const listing = await listItems(root, "notes", { fs });
    expect(listing.items.map((entry) => entry.name)).toEqual(names);
    expect(listing.revision).toBe((await listItems(root, "notes")).revision);
    expect((await listContent(root, "notes", { fs })).map((entry) => entry.name)).toEqual(names);
  });

  test("reads each file’s details once and avoids checking parent folders for every file", async () => {
    const asked = new Map<string, number>();
    const count = (path: string) => asked.set(path, (asked.get(path) ?? 0) + 1);
    const fs = {
      ...nodeFileSystem,
      stat: (path: string) => (count(path), nodeFileSystem.stat(path)),
      describe: (path: string) => (count(path), nodeFileSystem.describe(path)),
    };
    await listItems(root, "notes", { fs });
    for (let n = 0; n < COUNT; n++) expect(asked.get(join(folder, nameOf(n)))).toBe(1);
    expect(asked.get(root)).toBeLessThan(5);
    expect(asked.get(folder)).toBeLessThan(6);
  });

  test("sets the per-Nest and total read limits from the available core count", () => {
    expect([1, 2, 3, 4, 8, 64].map(entryReadLimits)).toEqual([
      { nest: 1, all: 2 },
      { nest: 1, all: 2 },
      { nest: 1, all: 2 },
      { nest: 2, all: 3 },
      { nest: 4, all: 7 },
      { nest: 8, all: 16 },
    ]);
  });

  test("shares one read limit across listings in the same Nest and enforces the total across Nests", async () => {
    let open = 0;
    let most = 0;
    const fs = {
      ...nodeFileSystem,
      describe: async (path: string) => {
        if (!path.endsWith(".txt")) return nodeFileSystem.describe(path);
        most = Math.max(most, ++open);
        await Bun.sleep(1);
        return nodeFileSystem.describe(path).finally(() => open--);
      },
    };
    const roots = await Promise.all(["b", "c", "d"].map((name) => nestOf(`limits-${name}`)));
    // Include a listing from the trash to check that it shares the same limit.
    const trashed = await nestOf(join("large-folder", ".nido", "trash", "entry", "item"));
    await Promise.all([root, root, trashed].map((from) => listItems(from, "notes", { fs })));
    expect(most).toBe(ENTRY_READS.nest);
    await Promise.all([root, ...roots].map((nestRoot) => listItems(nestRoot, "notes", { fs })));
    expect(most).toBe(ENTRY_READS.all);
  });

  test("lists a folder in another Nest while two listings in the first Nest wait for reads to finish", async () => {
    const other = await nestOf("not-waiting");
    let answer = () => {};
    const drive = new Promise<void>((resolve) => (answer = resolve));
    let waiting = 0;
    const slow = {
      ...nodeFileSystem,
      describe: async (path: string) => {
        if (path.endsWith(".txt")) {
          waiting++;
          await drive;
        }
        return nodeFileSystem.describe(path);
      },
    };
    const stuck = [1, 2].map(() => listItems(root, "notes", { fs: slow }));
    while (waiting < ENTRY_READS.nest) await Bun.sleep(1);
    expect((await listItems(other, "notes")).items).toHaveLength(20);
    expect(waiting).toBe(ENTRY_READS.nest);
    answer();
    for (const listing of await Promise.all(stuck)) expect(listing.items).toHaveLength(COUNT);
  });

  test("stops scheduling reads after a failure and reports the first error in name order", async () => {
    let asked = 0;
    const fs = {
      ...nodeFileSystem,
      describe: async (path: string) => {
        if (!path.endsWith(".txt")) return nodeFileSystem.describe(path);
        asked++;
        const name = basename(path);
        // The earlier entry fails later.
        if (name === nameOf(3)) await Bun.sleep(20);
        if (name === nameOf(3) || name === nameOf(5)) throw new Error(`EACCES: ${name}`);
        return nodeFileSystem.describe(path);
      },
    };
    const error = await listItems(root, "notes", { fs }).catch((thrown: unknown) => thrown);
    expect(error).toEqual(new Error(`EACCES: ${nameOf(3)}`));
    const askedThen = asked;
    expect(askedThen).toBeLessThan(COUNT);
    await Bun.sleep(20);
    expect(asked).toBe(askedThen);
  });

  test("rejects the listing if the folder becomes a symlink to a location outside the Nest", async () => {
    const nestRoot = join(dir, "swapped-folder");
    const outside = join(dir, "swapped-outside");
    for (const path of [join(nestRoot, ".nido"), join(nestRoot, "notes"), outside]) {
      await mkdir(path, { recursive: true });
    }
    await writeFile(join(nestRoot, "notes", "plan.txt"), "Text\n");
    await writeFile(join(outside, "plan.txt"), "Outside\n");
    let swapped = false;
    const fs = {
      ...nodeFileSystem,
      describe: async (path: string) => {
        if (path.endsWith("plan.txt") && !swapped) {
          swapped = true;
          await rename(join(nestRoot, "notes"), join(nestRoot, "moved"));
          await symlink(outside, join(nestRoot, "notes"), "junction");
        }
        return nodeFileSystem.describe(path);
      },
    };
    await expect(listItems(nestRoot, "notes", { fs })).rejects.toMatchObject({
      code: "outside-root",
    });
    expect(swapped).toBe(true);
  });
});

describe("listing Pages only", () => {
  const pagesOnly = async () =>
    pageFolders(nest.path, await readNestCatalog(nest.path, undefined, { fresh: true }));
  const names = (listing: ItemListing) => listing.items.map((entry) => entry.name);

  test("lists the Nido Pages and the folders with one below, and nothing else", async () => {
    const options = { pagesOnly: await pagesOnly() };
    // `inbox` holds only Markdown files, `code` and `archive` none.
    expect(names(await listItems(nest.path, ".", options))).toEqual([
      "areas",
      "projects",
      "resources",
    ]);
    // Not the samples folder, the reference, the symlink or the Office lock file.
    expect(names(await listItems(nest.path, "resources", options))).toEqual([
      "broken-metadata",
      "manual-page",
      "notes",
      "syntax-tour",
      "syntax-tour-copy",
    ]);
    // A Project's plain folders and Markdown files are left out, and its page.md too.
    expect(names(await listItems(nest.path, "projects/general-project", options))).toEqual([]);
    expect(names(await listItems(nest.path, "inbox", options))).toEqual([]);
    // Without the option, the same folder lists everything.
    expect(names(await listItems(nest.path, "inbox"))).toContain("quick-note.md");
  });

  test("applies the hidden-file rules, and counts only the hidden Pages and folders", async () => {
    const options = { pagesOnly: await pagesOnly() };
    const top = await listItems(nest.path, ".", options);
    // `.archive` holds a Page; `.DS_Store`, `.stfolder` and `Thumbs.db` aren't counted.
    expect(top.hiddenCount).toBe(1);
    const peek = await listItems(nest.path, ".", {
      ...options,
      hidden: { ...DEFAULT_HIDDEN_RULES, showHidden: true },
    });
    expect(names(peek)).toEqual([".archive", "areas", "projects", "resources"]);
    expect(names(await listItems(nest.path, ".archive", options))).toEqual(["old-project"]);
  });

  test("a new Nido Page brings its folders in, and one moved to trash takes them out", async () => {
    await mkdir(join(nest.path, "archive", "later", "plan"), { recursive: true });
    await writeFile(join(nest.path, "archive", "later", "plan", "page.md"), "# Plan\n");
    expect(names(await listItems(nest.path, ".", { pagesOnly: await pagesOnly() }))).toContain(
      "archive",
    );
    await moveToTrash(nest.path, "archive/later", { authority: "local-cli" });
    const after = await pagesOnly();
    expect([...after].filter((path) => path.startsWith("archive"))).toEqual([]);
    expect(names(await listItems(nest.path, ".", { pagesOnly: after }))).not.toContain("archive");
  });
});

describe("a Markdown file beside a `page.md` that isn't a readable file", () => {
  const collection = () =>
    `---\nnido:\n  schema: nido.page.v1\n  id: ${createId()}\n  collection: {}\n---\n`;
  const FOLDERS = ["broken-link", "folder", "link"];
  let root = "";

  beforeAll(async () => {
    root = join(dir, "unreadable-pages");
    await mkdir(join(root, ".nido"), { recursive: true });
    for (const folder of FOLDERS) {
      await mkdir(join(root, folder));
      await writeFile(join(root, folder, "garden-plan.md"), "Text\n");
    }
    await symlink("gone.md", join(root, "broken-link", "page.md"));
    await mkdir(join(root, "folder", "page.md"));
    // A folder whose `page.md` is a link isn't a page, whatever the link points to.
    await writeFile(join(root, "tasks.md"), collection());
    await symlink("../tasks.md", join(root, "link", "page.md"));
  });

  const expected = FOLDERS.map((folder) => [`${folder}/garden-plan.md`, null]);

  test("is found by name", async () => {
    const { items } = await findItemsByName(root, "garden-plan");
    expect(items.map((found) => [found.path, found.title]).sort()).toEqual(expected);
  });

  test("is in the Pages list", async () => {
    const pages = (await listPagesByFolder(root)).flatMap((group) => group.pages);
    expect(pages.map((page) => [page.path, page.title]).sort()).toEqual([
      ...expected,
      ["tasks.md", null],
    ]);
  });

  test("is in its folder's listing", async () => {
    for (const folder of FOLDERS) {
      expect(item(await listItems(root, folder), "garden-plan.md").title).toBeNull();
    }
  });

  test("opens", async () => {
    for (const folder of FOLDERS) {
      expect((await findItemByPath(root, `${folder}/garden-plan.md`)).title).toBeNull();
    }
  });

  test("is found and opens when `page.md` is a file that can't be read", async () => {
    const nestRoot = join(dir, "locked-page");
    const locked = join(nestRoot, "locked", "page.md");
    await mkdir(join(nestRoot, ".nido"), { recursive: true });
    await mkdir(join(nestRoot, "locked"));
    await writeFile(locked, collection());
    await writeFile(join(nestRoot, "locked", "garden-plan.md"), "Text\n");
    const fs = {
      ...nodeFileSystem,
      readByteChunks: (path: string) => {
        if (path === locked) throw new Error("EACCES: permission denied");
        return nodeFileSystem.readByteChunks(path);
      },
    };
    const { items } = await findItemsByName(nestRoot, "garden-plan", { fs });
    expect(items.map((found) => [found.path, found.title])).toEqual([
      ["locked/garden-plan.md", null],
    ]);
    expect((await findItemByPath(nestRoot, "locked/garden-plan.md", { fs })).title).toBeNull();
  });
});
