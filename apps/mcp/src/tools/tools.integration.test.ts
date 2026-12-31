import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ContentInspectError,
  ContentReadError,
  HomeLocatorReadError,
  savedHomeMissingMessage,
} from "@nido/core";
import { buildSampleHome, canLockFolders, writeGitRepository } from "@nido/core/testing";
import type { z } from "zod";
import { listDirectoryTool, listRootsTool, readFilesTool, readFileTool } from "./index.js";
import { toolError } from "./place.js";
import type { Tool } from "./tool.js";

const GARDEN_ID = "0199f3a2-0000-7000-8000-000000000001";
const page = (title: string, id: string | null, body: string, role = "") =>
  `---\ntitle: ${title}\nnido:\n  schema: nido.page.v1\n${id ? `  id: ${id}\n` : ""}${role}---\n\n${body}`;

let dir = "";
let homePath = "";
let nest = "";
let shop = "";

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "nido-mcp-tools-")));
  const home = await buildSampleHome(dir, { variant: "demo" });
  homePath = home.homePath;
  nest = home.nests[0]!.path;
  await mkdir(join(nest, "garden/beans"), { recursive: true });
  await writeFile(
    join(nest, "garden/page.md"),
    page("Garden", GARDEN_ID, "Plant the beans in May."),
  );
  await writeFile(join(nest, "garden/beans/page.md"), "Climbing beans.\n");
  await writeFile(join(nest, "garden/seed-list.txt"), "beans\n");
  shop = join(homePath, "repos/seed-shop");
  await writeGitRepository(shop);
  await mkdir(join(shop, "src"));
  await writeFile(join(shop, ".gitignore"), "*.log\n");
  await writeFile(join(shop, "debug.log"), "");
  await writeFile(join(shop, "README.md"), "# Seed shop\n");
  await writeFile(join(shop, "src/cart.ts"), "one\r\ntwo\r\nthree\r\n");
  await copyFile(join(nest, "resources/samples/sample.png"), join(shop, "photo.png"));
});

afterAll(() => rm(dir, { recursive: true, force: true }));

async function run<Input extends z.ZodType, Output extends z.ZodType>(
  tool: Tool<Input, Output>,
  input: z.input<Input>,
  findHome: () => Promise<string | null> = async () => homePath,
) {
  const result = await tool.run(tool.input.parse(input), {
    folder: dir,
    findHome,
    idMaps: new Map(),
    foundPages: new Map(),
  });
  expect<unknown>(tool.output.parse(result.answer)).toEqual(result.answer);
  return result;
}

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );

test("list_roots lists Nests and repositories", async () => {
  const { answer } = await run(listRootsTool, {});
  expect(answer).toEqual({
    roots: [
      { name: "personal", kind: "nest", path: nest },
      { name: "seed-shop", kind: "repository", path: shop },
    ],
  });
});

test("list_roots says how to fix a missing Home or what to do about a locked one", async () => {
  const listed = (error: Error) => failure(run(listRootsTool, {}, () => Promise.reject(error)));
  const missing = savedHomeMissingMessage(homePath);
  expect(await listed(new Error(missing))).toBe(missing);
  expect(await listed(new HomeLocatorReadError(homePath, "permission denied"))).toBe(
    `Unable to read the saved Home location (\`${homePath}\`): permission denied. Tell the user which path you couldn't read.`,
  );
  const locked = Object.assign(new Error("locked"), { code: "EACCES", path: homePath });
  expect(await listed(locked)).toBe(
    `Unable to list the roots at \`${homePath}\`: permission denied. Tell the user which path you couldn't read.`,
  );
});

test("adds a next step to Core and system errors", () => {
  const cases: [unknown, string][] = [
    [
      new ContentInspectError("not-found", "missing"),
      "the path wasn't found. Use `list_directory` to list the parent folder",
    ],
    [
      new ContentReadError("invalid", "it isn't a regular file"),
      "it isn't a regular file. Tell the user what failed and show them this error",
    ],
    [{ code: "EPERM" }, "permission denied. Tell the user which path you couldn't read"],
    [
      { code: "EIO" },
      "the drive couldn't be read. Tell the user what failed and show them this error",
    ],
    [
      { code: "UNKNOWN" },
      "an unexpected error (UNKNOWN). Tell the user what failed and show them this error",
    ],
  ];
  for (const [error, reason] of cases) {
    expect(toolError("read `file`", error).message).toBe(`Unable to read \`file\`: ${reason}.`);
  }
});

describe("list_directory", () => {
  test("includes page details only in Nests", async () => {
    const garden = join(nest, "garden");
    expect((await run(listDirectoryTool, { path: garden })).answer).toEqual({
      path: garden,
      entries: [
        { name: "beans", type: "directory", page: { kind: "page", title: "Beans" } },
        {
          name: "page.md",
          type: "file",
          page: { kind: "page", title: "Garden", id: GARDEN_ID },
        },
        { name: "seed-list.txt", type: "file" },
      ],
      totalEntries: 3,
      truncated: false,
    });
    const { entries } = (await run(listDirectoryTool, { path: nest })).answer;
    expect(entries).toContainEqual({
      name: "garden",
      type: "directory",
      page: { kind: "page", title: "Garden", id: GARDEN_ID },
    });
    expect(entries.map(({ name }) => name)).not.toContain(".nido");
    expect((await run(listDirectoryTool, { path: shop })).answer.entries).toEqual([
      { name: ".git", type: "directory" },
      { name: "src", type: "directory" },
      { name: ".gitignore", type: "file" },
      { name: "debug.log", type: "file" },
      { name: "photo.png", type: "file" },
      { name: "README.md", type: "file" },
    ]);
  });

  test("lists `.git` in a Nest and rejects `.nido` in a Nest or the Home", async () => {
    const repository = join(nest, "code");
    await writeGitRepository(repository);
    const names = async (path: string) =>
      (await run(listDirectoryTool, { path })).answer.entries.map(({ name }) => name);
    expect(await names(repository)).toContain(".git");
    expect(await names(join(repository, ".git"))).toContain("HEAD");
    for (const path of [join(nest, ".nido"), join(homePath, ".nido")]) {
      expect(await failure(run(listDirectoryTool, { path }))).toBe(
        `Unable to list \`${path}\`: \`list_directory\` skips \`.nido\`. Choose a folder outside \`.nido\`.`,
      );
    }
  });

  // Skip if this account can read files even when all permissions are off.
  test.skipIf(!canLockFolders)("lists the folder and reads a locked page's parent", async () => {
    const folder = join(nest, "locked-page");
    await mkdir(folder);
    await writeFile(join(folder, "page.md"), "Open.\n");
    await writeFile(join(folder, "locked.md"), "secret", { mode: 0o000 });
    const listed = (await run(listDirectoryTool, { path: folder })).answer.entries;
    expect(listed).toContainEqual({
      name: "locked.md",
      type: "file",
      page: { kind: "page", title: "locked.md" },
    });
    const { answer } = await run(readFileTool, { path: folder });
    expect(answer.content).toBe("Open.\n");
    expect(answer.page?.children).toEqual([
      { title: "locked.md", path: join(folder, "locked.md") },
    ]);
    // Remove the locked page so a later test can read every file in the Nest.
    await rm(folder, { recursive: true });
  });

  test("flags truncated lists and rejects files and relative paths", async () => {
    const cut = await run(listDirectoryTool, { path: shop, maxEntries: 2 });
    expect(cut.answer).toMatchObject({ totalEntries: 6, truncated: true });
    expect(cut.answer.entries).toHaveLength(2);
    const file = join(shop, "README.md");
    expect(await failure(run(listDirectoryTool, { path: file }))).toBe(
      `Unable to list \`${file}\`: the path points to a file. Use \`read_file\` to read it.`,
    );
    expect(await failure(run(listDirectoryTool, { path: "src" }))).toBe(
      "Unable to list `src`: the path is relative. Give an absolute path that starts with a root's path from `list_roots`.",
    );
  });
});

describe("read_file", () => {
  test("returns the same page and children for the folder and its page.md", async () => {
    const path = join(nest, "garden/page.md");
    const expected: z.output<typeof readFileTool.output> = {
      path,
      content: page("Garden", GARDEN_ID, "Plant the beans in May."),
      startLine: 1,
      endLine: 8,
      totalLines: 8,
      page: {
        kind: "page",
        title: "Garden",
        id: GARDEN_ID,
        children: [{ title: "Beans", path: join(nest, "garden/beans") }],
      },
    };
    expect((await run(readFileTool, { path })).answer).toEqual(expected);
    expect((await run(readFileTool, { path: join(nest, "garden") })).answer).toEqual(expected);
  });

  test("returns up to 100 child pages only when the read starts at line 1", async () => {
    const folder = join(nest, "many");
    await mkdir(folder);
    await writeFile(join(folder, "page.md"), "one\ntwo\n");
    const add = (index: number) => writeFile(join(folder, `${index}.md`), "");
    for (let index = 1; index <= 100; index++) await add(index);
    const pageFrom = async (startLine?: number) =>
      (await run(readFileTool, { path: folder, startLine })).answer.page;
    const all = await pageFrom();
    expect(all?.children).toHaveLength(100);
    expect(all?.childrenTruncated).toBeUndefined();
    await add(101);
    const cut = await pageFrom(1);
    expect(cut?.children).toHaveLength(100);
    expect(cut?.childrenTruncated).toBe(true);
    expect(await pageFrom(2)).toEqual({ kind: "page", title: "Many" });
  });

  test("returns the requested lines and the next line number", async () => {
    const path = join(shop, "src/cart.ts");
    expect((await run(readFileTool, { path, startLine: 1, endLine: 2 })).answer).toEqual({
      path,
      content: "one\r\ntwo\r\n",
      startLine: 1,
      endLine: 2,
      totalLines: 3,
      nextStartLine: 3,
    });
  });

  test("returns image bytes and rejects oversized images and unknown binary files", async () => {
    const path = join(shop, "photo.png");
    const { answer, images } = await run(readFileTool, { path });
    const data = await readFile(path);
    expect(answer).toEqual({ path, mediaType: "image/png", size: data.length });
    expect(images?.map((image) => Buffer.from(image.data).equals(data))).toEqual([true]);

    const large = join(dir, "large.png");
    await writeFile(large, Buffer.concat([data, Buffer.alloc(4 * 1024 * 1024)]));
    expect(await failure(run(readFileTool, { path: large }))).toBe(
      `Unable to read \`${large}\`: the image is larger than 4 MB. Tell the user it's too large to view.`,
    );
    const broken = join(dir, "broken.png");
    await writeFile(broken, Buffer.from([0, 1, 2]));
    expect(await failure(run(readFileTool, { path: broken }))).toBe(
      `Unable to read \`${broken}\`: the file is binary or not valid UTF-8. Tell the user you can't read it as text.`,
    );
  });

  test("keeps surrogate pairs intact and limits text by byte count", async () => {
    const path = join(dir, "long.txt");
    await writeFile(path, `${"é".repeat(2_000)}\n${"é".repeat(1_999)}🌱\nend\n`);
    const long = (await run(readFileTool, { path })).answer;
    expect(long.content).toBe(`${"é".repeat(2_000)}\n${"é".repeat(1_999)}\nend\n`);
    expect(long.cutLines).toEqual([2]);

    const big = join(dir, "big.txt");
    await writeFile(big, `${"x".repeat(1_023)}\n`.repeat(300));
    expect((await run(readFileTool, { path: big })).answer).toMatchObject({
      endLine: 256,
      totalLines: 300,
      nextStartLine: 257,
    });
  });

  test("says why a file can't be read", async () => {
    const reasons: [string, string][] = [
      [
        join(shop, "src/tax.ts"),
        "the path wasn't found. Use `list_directory` to list the parent folder",
      ],
      [
        join(shop, "README.md/inside"),
        "the path wasn't found. Use `list_directory` to list the parent folder",
      ],
      [join(shop, "src"), "the folder has no page. Use `list_directory` to see what's inside"],
    ];
    for (const [path, reason] of reasons) {
      expect(await failure(run(readFileTool, { path }))).toBe(
        `Unable to read \`${path}\`: ${reason}.`,
      );
    }
    const past = { path: join(shop, "src/cart.ts"), startLine: 9 };
    expect(await failure(run(readFileTool, past))).toBe(
      `Unable to read \`${past.path}\`: \`startLine\` is past the end of the file. Choose a line from 1 to 3.`,
    );
  });

  test("gives valid guidance for empty and one-line files", async () => {
    const empty = join(shop, "debug.log");
    expect(await failure(run(readFileTool, { path: empty, startLine: 1 }))).toBe(
      `Unable to read \`${empty}\`: the file is empty.`,
    );
    const single = join(shop, "README.md");
    expect(await failure(run(readFileTool, { path: single, startLine: 2 }))).toBe(
      `Unable to read \`${single}\`: the file has only one line. Set \`startLine\` to 1.`,
    );
  });

  // Skip when file permissions cannot block the read.
  test.skipIf(!canLockFolders)("reports permission denied for a locked file", async () => {
    const path = join(dir, "locked.txt");
    await writeFile(path, "secret", { mode: 0o000 });
    expect(await failure(run(readFileTool, { path }))).toBe(
      `Unable to read \`${path}\`: permission denied. Tell the user which path you couldn't read.`,
    );
  });
});

describe("read_files", () => {
  test("numbers lines and reports errors per file", async () => {
    const files = [
      { path: join(nest, "garden/page.md"), startLine: 8, endLine: 8 },
      { path: join(shop, "src/tax.ts") },
      { path: join(shop, "src/cart.ts"), endLine: 2 },
      { path: join(shop, "photo.png") },
      { path: join(shop, "src/cart.ts"), startLine: 3, endLine: 2 },
    ];
    const { answer, images } = await run(readFilesTool, { files });
    expect(answer).toMatchObject({
      files: [
        {
          path: files[0]!.path,
          startLine: 8,
          endLine: 8,
          totalLines: 8,
          content: "8\tPlant the beans in May.",
          page: { kind: "page", title: "Garden", id: GARDEN_ID },
        },
        {
          path: files[1]!.path,
          error: `Unable to read \`${files[1]!.path}\`: the path wasn't found. Use \`list_directory\` to list the parent folder.`,
        },
        { path: files[2]!.path, content: "1\tone\n2\ttwo", nextStartLine: 3 },
        { path: files[3]!.path, mediaType: "image/png" },
        {
          path: files[4]!.path,
          error: `Unable to read \`${files[4]!.path}\`: \`endLine\` comes before \`startLine\`. Set \`endLine\` to \`startLine\` or a later line.`,
        },
      ],
      summary: { requested: 5, ok: 3, failed: 2 },
    });
    expect(answer.files[0]?.page).not.toHaveProperty("children");
    expect(images).toHaveLength(1);
  });

  test("suggests a separate read when the images together exceed 8 MB", async () => {
    const path = join(dir, "batch.png");
    const data = await readFile(join(shop, "photo.png"));
    await writeFile(path, Buffer.concat([data, Buffer.alloc(3 * 1024 * 1024)]));
    const { answer } = await run(readFilesTool, { files: [{ path }, { path }, { path }] });
    expect(answer.files[2]?.error).toBe(
      `Unable to read \`${path}\`: this image would put the total over 8 MB of images. Read it separately with \`read_file\`.`,
    );
  });

  test("limits each call to 1 MB of text and 20 files", async () => {
    const path = join(dir, "part.txt");
    await writeFile(path, `${"x".repeat(1_023)}\n`.repeat(256));
    const { answer } = await run(readFilesTool, { files: Array(5).fill({ path }) });
    expect(answer.summary).toEqual({ requested: 5, ok: 4, failed: 1 });
    expect(answer.files[4]?.error).toBe(
      `Unable to read \`${path}\`: this file would put the total over 1 MB of text. Read it separately with \`read_file\`.`,
    );
    expect(readFilesTool.input.safeParse({ files: Array(21).fill({ path }) }).success).toBe(false);
  });
});

test("reading and listing leave Nest files unchanged", async () => {
  const snapshot = async () => {
    const files = await readdir(nest, { recursive: true, withFileTypes: true });
    const contents = files
      .filter((file) => file.isFile())
      .map(async ({ parentPath, name }) => {
        const path = join(parentPath, name);
        return `${path} ${Bun.hash(await readFile(path))}`;
      });
    return (await Promise.all(contents)).sort();
  };
  const before = await snapshot();
  await run(listRootsTool, {});
  await run(listDirectoryTool, { path: join(nest, "garden") });
  // This page has no ID.
  const path = join(nest, "garden/beans/page.md");
  expect((await run(readFileTool, { path })).answer.page).toEqual({
    kind: "page",
    title: "Beans",
    children: [],
  });
  await run(readFilesTool, { files: [{ path }] });
  expect(await snapshot()).toEqual(before);
});
