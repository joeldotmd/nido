import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { takeNestTurn, type IdMap } from "@nido/core";
import { buildSampleHome, writeGitRepository } from "@nido/core/testing";
import type { z } from "zod";
import {
  createFileTool,
  createFolderTool,
  createPageTool,
  editFileTool,
  fetchTool,
  readFileTool,
  searchTool,
} from "./index.js";
import type { Tool, ToolContext } from "./tool.js";

const GARDEN_ID = "0199f3a2-0000-7000-8000-000000000001";
const TELL_USER = "so they can do it themselves.";

let dir = "";
let homePath = "";
let nest = "";
let shop = "";
let garden = "";
const idMaps = new Map<string, IdMap>();
const foundPages = new Map<string, string>();

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "nido-mcp-changes-")));
  const home = await buildSampleHome(dir, { variant: "demo" });
  homePath = home.homePath;
  nest = home.nests[0]!.path;
  garden = join(nest, "garden");
  await mkdir(garden);
  await writeFile(
    join(garden, "page.md"),
    `---\ntitle: Garden\nnido:\n  schema: nido.page.v1\n  id: ${GARDEN_ID}\n---\n\nPlant the beans in May.\n`,
  );
  shop = join(homePath, "repos/seed-shop");
  await writeGitRepository(shop);
  await writeFile(join(shop, ".gitignore"), "*.log\n");
  await writeFile(join(shop, "README.md"), "# Seed shop\n");
  await writeFile(join(shop, "debug.log"), "one\n");
  git("add", ".gitignore", "README.md");
});

afterAll(() => rm(dir, { recursive: true, force: true }));

function git(...args: string[]): string {
  const { stdout, exitCode } = Bun.spawnSync(["git", "-C", shop, ...args]);
  expect(exitCode).toBe(0);
  return stdout.toString();
}

async function run<Input extends z.ZodType, Output extends z.ZodType>(
  tool: Tool<Input, Output>,
  input: z.input<Input>,
  context: Partial<ToolContext> = {},
): Promise<z.output<Output>> {
  const { answer } = await tool.run(tool.input.parse(input), {
    folder: dir,
    findHome: async () => homePath,
    idMaps,
    foundPages,
    ...context,
  });
  expect<unknown>(tool.output.parse(answer)).toEqual(answer);
  return answer;
}

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => "no error",
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );

const fileWith = async (path: string, text: string | Uint8Array) => {
  await writeFile(path, text);
  return path;
};

describe("create_page", () => {
  test("creates pages in a folder, a page, and a single-file page", async () => {
    const made = await run(createPageTool, {
      folder: garden,
      title: "Greenhouse",
      text: "Order the glass in March.",
    });
    const path = join(garden, "greenhouse/page.md");
    expect(made).toEqual({
      path,
      page: { kind: "page", title: "Greenhouse", id: expect.any(String) },
      parentPath: garden,
    });
    const read = await run(readFileTool, { path });
    expect(read.content).toContain("Order the glass in March.");
    expect(read.page).toMatchObject(made.page);

    const again = await run(createPageTool, {
      folder: join(garden, "page.md"),
      title: "Greenhouse",
    });
    expect(again.path).toBe(join(garden, "greenhouse-2/page.md"));
    expect(again.parentPath).toBe(garden);

    const single = await fileWith(join(garden, "beans.md"), "Climbing beans.\n");
    const child = await run(createPageTool, { folder: single, title: "Sowing" });
    expect(child).toMatchObject({
      path: join(garden, "beans/sowing/page.md"),
      parentPath: join(garden, "beans"),
    });
    expect(await readFile(join(garden, "beans/page.md"), "utf8")).toContain("Climbing beans.");
  });

  test("keeps the typed title and creates projects from the template", async () => {
    const special = await run(createPageTool, { folder: nest, title: "Café: a/b & “more”" });
    expect(special.page.title).toBe("Café: a/b & “more”");
    expect((await run(readFileTool, { path: special.path })).page).toMatchObject(special.page);
    const project = await run(createPageTool, { folder: nest, title: "New shed", kind: "project" });
    expect(project.page.kind).toBe("project");
    expect((await run(readFileTool, { path: project.path })).page).toMatchObject(project.page);
  });

  test("finds a new page by ID and in the next search", async () => {
    // Fill the saved ID map first, so creating the page has to invalidate it.
    await run(fetchTool, { id: GARDEN_ID });
    const { page, path } = await run(createPageTool, {
      folder: garden,
      title: "Quince tree",
      text: "Prune the quince in winter.",
    });
    expect((await run(fetchTool, { id: page.id ?? "" })).text).toContain("Prune the quince");
    const { results } = await run(searchTool, { query: "quince" });
    expect(JSON.stringify(results)).toContain(page.id ?? path);
  });

  test("says what to do instead", async () => {
    const create = (input: Partial<z.input<typeof createPageTool.input>>) =>
      failure(run(createPageTool, { folder: garden, title: "Plan", ...input }));
    expect(await create({ text: "---\ntitle: Plan\n---\n" })).toBe(
      "Unable to create `Plan`: `text` starts with frontmatter. Remove the frontmatter and try again.",
    );
    expect(await create({ kind: "project", text: "Hello" })).toBe(
      "Unable to create `Plan`: projects don't accept text. Create the project without `text`, then add the text with `edit_file`.",
    );
    expect(await create({ folder: shop })).toBe(
      "Unable to create `Plan`: pages can only be created in a Nest. Use `create_file` to create a Markdown file in this repository.",
    );
    expect(await create({ folder: join(garden, "missing") })).toBe(
      `Unable to create \`Plan\`: the folder \`${join(garden, "missing")}\` doesn't exist. Create it with \`create_folder\` first.`,
    );
    expect(await create({ folder: dir })).toContain("isn't in any of the user's Nests");
    expect(await create({ folder: join(nest, ".nido") })).toBe(
      "Unable to create `Plan`: pages can't be created in `.nido` with this tool. Choose a path outside `.nido`.",
    );
    const single = await fileWith(join(garden, "peas.md"), "Sugar peas.\n");
    expect(await create({ folder: single, kind: "project" })).toBe(
      "Unable to create `Plan`: `folder` points to a page that is a single file, so it can't contain a project. Give a folder instead.",
    );
    const badTitle = (title: string) =>
      `Unable to create \`${title}\`: this title can't be used as a folder name. Give a \`title\` with letters or numbers, without \`/\` or \`\\\`, and no longer than 255 bytes.`;
    expect(await create({ title: "???" })).toBe(badTitle("???"));
    expect(await create({ title: "a/b", kind: "project" })).toBe(badTitle("a/b"));
    for (const title of ["???", "a/b"])
      expect(await create({ folder: single, title })).toBe(badTitle(title));
    expect(await readFile(single, "utf8")).toBe("Sugar peas.\n");
    expect(await readdir(garden)).not.toContain("plan");
  });
});

describe("create_file and create_folder", () => {
  test("create items in Nests and repositories without staging them", async () => {
    const list = join(garden, "seed-list.txt");
    expect(await run(createFileTool, { path: list, text: "beans\n" })).toEqual({ path: list });
    expect(await readFile(list, "utf8")).toBe("beans\n");
    const src = join(shop, "src");
    expect(await run(createFolderTool, { path: src })).toEqual({ path: src });
    await run(createFileTool, { path: join(src, "cart.ts"), text: "export {};\n" });
    expect(git("status", "--porcelain")).toContain("?? src/\n");
  });

  test("never replace anything and name the missing folder", async () => {
    const readme = join(shop, "README.md");
    expect(await failure(run(createFileTool, { path: readme, text: "new" }))).toBe(
      `Unable to create \`${readme}\`: this file already exists in that location. Use \`edit_file\` to change it.`,
    );
    expect(await readFile(readme, "utf8")).toBe("# Seed shop\n");
    expect(await failure(run(createFolderTool, { path: garden }))).toBe(
      `Unable to create \`${garden}\`: this folder already exists in that location. Use the existing folder, or give a different \`path\`.`,
    );
    const deep = join(shop, "docs/guides/start.md");
    expect(await failure(run(createFileTool, { path: deep }))).toBe(
      `Unable to create \`${deep}\`: the folder \`${join(shop, "docs/guides")}\` doesn't exist. Create it with \`create_folder\` first.`,
    );
    for (const root of [nest, shop]) {
      expect(await failure(run(createFolderTool, { path: root }))).toContain(
        "this folder already exists",
      );
      expect(await failure(run(createFileTool, { path: root }))).toContain(
        "a folder with this name already exists",
      );
      const elsewhere = join(dirname(root), "missing", basename(root));
      expect(await failure(run(createFolderTool, { path: elsewhere }))).toContain(
        "isn't in any of the user's Nests or repositories",
      );
    }
    for (const name of [" ", "a".repeat(256)]) {
      const path = join(garden, name);
      expect(await failure(run(createFileTool, { path }))).toBe(
        `Unable to create \`${path}\`: a name can't be blank, contain \`\\\`, or be longer than 255 bytes. Give a different \`path\`.`,
      );
    }
    const inFile = join(readme, "start.md");
    expect(await failure(run(createFileTool, { path: inFile }))).toContain("isn't a folder");
  });

  test("refuse page IDs, ignored files, `.git`, `.nido`, and paths outside the roots", async () => {
    const text = `---\nnido:\n  schema: nido.page.v1\n  id: ${GARDEN_ID}\n---\n`;
    const copy = join(garden, "copy.md");
    expect(await failure(run(createFileTool, { path: copy, text }))).toBe(
      `Unable to create \`${copy}\`: \`text\` contains a page ID. Use \`create_page\` to create the page, which automatically adds its ID.`,
    );
    const log = join(shop, "new.log");
    expect(await failure(run(createFileTool, { path: log }))).toBe(
      `Unable to create \`${log}\`: Git would ignore this file, so a mistake couldn't be undone. Tell the user what to create ${TELL_USER}`,
    );
    const hook = join(shop, ".git/hook");
    expect(await failure(run(createFileTool, { path: hook }))).toBe(
      `Unable to create \`${hook}\`: files can't be created in \`.git\` with this tool. Tell the user what to create ${TELL_USER}`,
    );
    expect(await failure(run(createFolderTool, { path: hook }))).toContain(": folders can't be");
    const inNido = join(nest, ".nido/x");
    expect(await failure(run(createFolderTool, { path: inNido }))).toBe(
      `Unable to create \`${inNido}\`: folders can't be created in \`.nido\` with this tool. Choose a path outside \`.nido\`.`,
    );
    await symlink(dir, join(garden, "out"));
    for (const path of [join(dir, "x.txt"), join(dir, "no/x.txt"), join(garden, "out/x.txt")]) {
      expect(await failure(run(createFileTool, { path }))).toContain("isn't in any of the user's");
    }
    expect(await readdir(dir)).not.toContain("x.txt");
    expect(await failure(run(createFileTool, { path: "x.txt" }))).toContain("path is relative");
  });
});

describe("edit_file", () => {
  const edit = (
    path: string,
    edits: z.input<typeof editFileTool.input>["edits"],
    context?: Partial<ToolContext>,
  ) => run(editFileTool, { path, edits }, context);

  test("edits a page through its folder and a tracked file in a repository", async () => {
    const answer = await edit(garden, [
      { oldText: "May", newText: "April" },
      { newText: "Water them daily." },
    ]);
    const path = join(garden, "page.md");
    expect(answer).toEqual({ path, replaced: 2 });
    expect(await readFile(path, "utf8")).toEndWith(
      "Plant the beans in April.\nWater them daily.\n",
    );
    const readme = join(shop, "README.md");
    await edit(readme, [{ oldText: "Seed", newText: "Flower" }]);
    expect(git("status", "--porcelain", "README.md")).toBe("AM README.md\n");
  });

  test("edits an ignored file only if Git tracks it", async () => {
    const path = join(shop, "debug.log");
    const change = () => edit(path, [{ oldText: "one", newText: "two" }]);
    expect(await failure(change())).toBe(
      `Unable to edit \`${path}\`: Git ignores this file, so a mistake couldn't be undone. Nothing was changed. Tell the user what to change ${TELL_USER}`,
    );
    git("add", "--force", "debug.log");
    expect((await change()).replaced).toBe(1);
  });

  test("says which text didn't match and changes nothing", async () => {
    const text = "bean\n\nbean\nbean\n";
    const path = await fileWith(join(garden, "rows.txt"), text);
    expect(await failure(edit(path, [{ oldText: "pea", newText: "" }]))).toBe(
      `Unable to edit \`${path}\`: \`oldText\` wasn't found. Nothing was changed. Read the file and try again.`,
    );
    const edits = [{ newText: "last" }, { oldText: "bean", newText: "pea" }];
    expect(await failure(edit(path, edits))).toBe(
      `Unable to edit \`${path}\`: the \`oldText\` in edit 2 matches at lines 1, 3, and 4. Nothing was changed. Add more surrounding text to match only one, or set \`all\` to true to change them all.`,
    );
    expect(await failure(edit(path, [{ newText: "last" }, { oldText: "pea", newText: "" }]))).toBe(
      `Unable to edit \`${path}\`: the \`oldText\` in edit 2 wasn't found. Nothing was changed. Read the file and try again.`,
    );
    expect(await readFile(path, "utf8")).toBe(text);
    expect((await edit(path, [{ oldText: "bean", newText: "pea", all: true }])).replaced).toBe(3);

    const next =
      "Nothing was changed. Add more surrounding text to match only one, or set `all` to true to change them all.";
    for (const [content, places] of [
      ["bean\n".repeat(12), "matches 12 times. The first matches are at lines 1, 2, and 3"],
      ["bean ".repeat(6), "matches 6 times. The first matches are on line 1"],
      ["bean bean\n", "matches more than once on line 1"],
    ] as const) {
      await writeFile(path, content);
      expect(await failure(edit(path, [{ oldText: "bean", newText: "pea" }]))).toBe(
        `Unable to edit \`${path}\`: the \`oldText\` in edit 1 ${places}. ${next}`,
      );
    }
  });

  test("keeps page IDs and refuses binary files, `.git`, and links out of the roots", async () => {
    const page = join(garden, "page.md");
    expect(await failure(edit(page, [{ oldText: GARDEN_ID, newText: "new" }]))).toBe(
      `Unable to edit \`${page}\`: the edit would change the page's ID. Nothing was changed. Leave out the part that changes the ID, then try again.`,
    );
    const reasonFor = async (oldText: string, newText: string, path = page) =>
      (await failure(edit(path, [{ oldText, newText }]))).replace(
        `Unable to edit \`${path}\`: `,
        "",
      );
    const metadata = `nido:\n  schema: nido.page.v1\n  id: ${GARDEN_ID}\n`;
    expect(await reasonFor(metadata, "")).toBe(
      "the edit would remove the page's ID. Nothing was changed. Leave out the part that removes the ID, then try again.",
    );
    expect(await reasonFor("title: Garden", 'title: "Garden')).toBe(
      "the edit would leave the page with frontmatter that can't be read. Nothing was changed. Fix the frontmatter in the edit, then try again.",
    );
    const plain = await fileWith(join(garden, "plain.md"), "Hi\n");
    expect(await reasonFor("Hi", `---\n${metadata}---\nHi`, plain)).toBe(
      "the edit would add an ID to a page that has none. Nothing was changed. Leave out the part that adds the ID, then try again.",
    );
    const add = [{ newText: "x" }];
    const binary = await fileWith(join(garden, "data.bin"), Uint8Array.of(0, 255));
    expect(await failure(edit(binary, add))).toContain("binary or not valid UTF-8");
    const settings = join(nest, ".nido/nest.json");
    expect(await failure(edit(settings, add))).toBe(
      `Unable to edit \`${settings}\`: files in \`.nido\` can't be changed with this tool. Tell the user what to change ${TELL_USER}`,
    );
    const config = join(shop, ".git/HEAD");
    expect(await failure(edit(config, add))).toBe(
      `Unable to edit \`${config}\`: files in \`.git\` can't be changed with this tool. Tell the user what to change ${TELL_USER}`,
    );
    const secret = await fileWith(join(dir, "secret.txt"), "secret\n");
    const link = join(garden, "secret.txt");
    await symlink(secret, link);
    expect(await failure(edit(link, add))).toBe(
      `Unable to edit \`${link}\`: this file isn't in any of the user's Nests or repositories. Use \`list_roots\` to see the folders where this tool can change files.`,
    );
    expect(await readFile(secret, "utf8")).toBe("secret\n");
    expect(await failure(edit(join(garden, "gone.txt"), add))).toContain("the path wasn't found");
  });
});

describe("while another change runs in the Nest", () => {
  const holdNest = () => takeNestTurn(nest, { kind: "alone" }, { what: "change" });

  test("gives up after the limit, but repositories don't wait", async () => {
    const path = await fileWith(join(garden, "wait.txt"), "one\n");
    const edits = [{ oldText: "one", newText: "two" }];
    const held = await holdNest();
    try {
      expect(await failure(run(editFileTool, { path, edits }, { maxWaitMs: 100 }))).toBe(
        `Unable to edit \`${path}\`: another change is still running in this Nest. Nothing was changed. Try again in a moment.`,
      );
      const late = join(garden, "late.txt");
      expect(await failure(run(createFileTool, { path: late }, { maxWaitMs: 100 }))).toBe(
        `Unable to create \`${late}\`: another change is still running in this Nest. Try again in a moment.`,
      );
      await run(createFileTool, { path: join(shop, "free.txt") }, { maxWaitMs: 100 });
    } finally {
      await held.release();
    }
    expect(await readFile(path, "utf8")).toBe("one\n");
    expect((await run(editFileTool, { path, edits })).replaced).toBe(1);
  });

  test("a canceled call never starts its change", async () => {
    const path = join(garden, "canceled.txt");
    const held = await holdNest();
    const call = new AbortController();
    const waiting = failure(run(createFileTool, { path }, { signal: call.signal }));
    await Bun.sleep(100);
    call.abort();
    await waiting;
    await held.release();
    expect(await readdir(garden)).not.toContain("canceled.txt");
  });
});
