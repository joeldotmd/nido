import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  buildSampleHome,
  canLockFolders,
  temporaryLocatorEnv,
  useTemporaryHome,
  writeGitRepository,
} from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { contentView, type ViewFlags } from "./content-view.js";
import { runFindTextCommand, type TextOptions } from "./find-text.js";

const TOO_LARGE_BYTES = 2 * 1024 * 1024 + 1;

let root = "";
let nest = "";
let shop = "";
let env: Record<string, string> = {};

async function write(folder: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
}

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-find-text-"));
  const home = await buildSampleHome(join(root, "sample"), { variant: "demo" });
  nest = home.nests[0]!.path;
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home.homePath);
  await write(nest, {
    "garden/page.md": "---\ntitle: Garden\n---\n\nPlant the beans in May.\n",
    "garden/beans/page.md": "Soak the beans overnight.\n",
    "garden/list.txt": "peas\nbeans\n",
  });
  shop = join(root, "seed-shop");
  await write(shop, {
    "src/cart.ts": "export function total(items: Item[]) {\n  return 0;\n}\n",
    "src/checkout.ts": `${"\n".repeat(9)}const sum = total(cart.items);\n// The total(\n`,
    "coverage/report.js": "total(\n",
    ".gitignore": "coverage/\n",
  });
  await writeGitRepository(shop);
}, 15_000);

afterEach(async () => {
  configureCliColor("never");
  await rm(root, { recursive: true, force: true });
});

async function find(
  name: string | undefined,
  text: string,
  {
    flags = {},
    rootPath = shop,
    closeAfter = Infinity,
    ...options
  }: Partial<TextOptions> & {
    flags?: ViewFlags;
    rootPath?: string;
    /** Simulates `head` closing the pipe after this many lines. */
    closeAfter?: number;
  } = {},
) {
  const closed = new AbortController();
  const out: string[] = [];
  const err: string[] = [];
  const ok = await runFindTextCommand(
    name,
    { text, regex: false, matchCase: false, ...options },
    {
      rootPath,
      print: (line) => {
        out.push(line);
        if (out.length >= closeAfter) closed.abort();
      },
      signal: closed.signal,
      printError: (line) => err.push(line),
      platform: "linux",
      iconMode: "none",
      view: (searchRoot, defaults) => contentView(searchRoot, { ...defaults, ...flags }, env),
    },
  );
  return { ok, out, err };
}

describe("nido find --text", () => {
  test("prints matching lines under each file, with line numbers aligned", async () => {
    expect(await find(undefined, "TOTAL(")).toEqual({
      ok: true,
      out: [
        "src/cart.ts",
        "1  export function total(items: Item[]) {",
        "",
        "src/checkout.ts",
        "10  const sum = total(cart.items);",
        "11  // The total(",
      ],
      err: [],
    });
  });

  test("marks matches in bold only when color is on", async () => {
    configureCliColor("always");
    const [, line] = (await find("cart", "total(")).out;
    expect(line).toContain("export function \u001b[1mtotal(\u001b[22mitems");
  });

  test("searches a Nest from any of its folders", async () => {
    expect((await find(undefined, "the beans", { rootPath: join(nest, "areas") })).out).toEqual([
      "garden/page.md",
      "5  Plant the beans in May.",
      "",
      "garden/beans/page.md",
      "1  Soak the beans overnight.",
    ]);
  });

  test("checks each nested page against the name or pattern separately", async () => {
    expect((await find("garden", "beans", { rootPath: nest })).out).toEqual([
      "garden/page.md",
      "5  Plant the beans in May.",
    ]);
    expect((await find("garden/**", "beans", { rootPath: nest })).out).toEqual([
      "garden/beans/page.md",
      "1  Soak the beans overnight.",
      "",
      "garden/list.txt",
      "2  beans",
    ]);
  });

  test("combines a pattern, --type, --regex, and --match-case", async () => {
    const options = { rootPath: nest, regex: true, matchCase: true };
    expect(
      (await find("garden/**", "^b.*s$", { ...options, flags: { types: ["file"] } })).out,
    ).toEqual(["garden/list.txt", "2  beans"]);
    expect((await find("garden/**", "^B.*s$", options)).out).toEqual(["No matches."]);
  });

  test("skips Git-ignored files outside a Nest unless asked", async () => {
    expect((await find("report", "total(")).out).toEqual(["No matches."]);
    expect((await find("report", "total(", { flags: { hideGitIgnored: false } })).out).toEqual([
      "coverage/report.js",
      "1  total(",
    ]);
  });

  test("stops after 200 matching lines", async () => {
    await write(shop, { "many.txt": "beans\n".repeat(201) });
    const { ok, out } = await find(undefined, "beans");
    expect(ok).toBe(true);
    expect(out.slice(-3)).toEqual(["200  beans", "", "Showing the first 200 matches"]);
  });

  test("lists up to ten files over 2 MB and counts the rest", async () => {
    await write(shop, { "data/orders.json": "a".repeat(TOO_LARGE_BYTES) });
    expect((await find(undefined, "refund")).out).toEqual([
      "No matches.",
      "",
      "Not searched: 1 file",
      "data/orders.json  larger than 2 MB",
    ]);
    const more = Array.from({ length: 10 }, (_, index) => `data/x${index}.json`);
    await write(shop, Object.fromEntries(more.map((path) => [path, "a".repeat(TOO_LARGE_BYTES)])));
    const { out } = await find(undefined, "refund");
    expect(out.slice(2, 4)).toEqual([
      "Not searched: 11 files",
      "data/orders.json  larger than 2 MB",
    ]);
    expect(out.slice(-2)).toEqual(["data/x8.json      larger than 2 MB", "and 1 more file"]);
  });

  test.skipIf(!canLockFolders)("lists unreadable files and counts unreadable folders", async () => {
    await write(shop, { "notes/2025.md": "total(\n", "private/a.txt": "total(\n" });
    await chmod(join(shop, "notes/2025.md"), 0o000);
    await chmod(join(shop, "private"), 0o000);
    try {
      const { ok, out } = await find("*.md", "total(");
      expect(ok).toBe(true);
      expect(out).toEqual([
        "No matches.",
        "",
        "1 folder couldn't be read.",
        "",
        "Not searched: 1 file",
        "notes/2025.md  permission denied",
      ]);
    } finally {
      await chmod(join(shop, "private"), 0o755);
    }
  });

  test.skipIf(!canLockFolders)("reports how many folders it can't read in a Nest", async () => {
    await write(nest, { "private/a.txt": "beans\n" });
    await chmod(join(nest, "private"), 0o000);
    try {
      const { out } = await find("list.txt", "beans", { rootPath: nest });
      expect(out).toEqual(["garden/list.txt", "2  beans", "", "1 folder couldn't be read."]);
    } finally {
      await chmod(join(nest, "private"), 0o755);
    }
  });

  test("replaces control characters with spaces but keeps tabs", async () => {
    await write(shop, { "odd.txt": "\ta\u001b[2J\rb\u009b total( c\n" });
    configureCliColor("always");
    const { out } = await find("odd.txt", "total(");
    expect(out[1]).toEndWith("  \ta [2J b  \u001b[1mtotal(\u001b[22m c");
  });

  test("stops without a note when output closes", async () => {
    const { ok, out, err } = await find(undefined, "total(", { closeAfter: 2 });
    expect({ ok, out, err }).toEqual({
      ok: true,
      out: ["src/cart.ts", "1  export function total(items: Item[]) {"],
      err: [],
    });
  });

  test("warns when a slow regular expression may have missed matches", async () => {
    await write(shop, { "slow.txt": `${"a".repeat(48)}b\n` });
    expect((await find("slow", "^(a+)+$", { regex: true })).out).toEqual([
      "No matches.",
      "",
      "The regular expression was too slow on some lines, so some matches may be missing.",
    ]);
  }, 30_000);

  test.each([
    ["", false, 'Unable to use `--text ""`: enter some text.'],
    ["a\nb", false, "Unable to use `--text`: matches can't span multiple lines."],
    ["a\nb", true, "Unable to use `--text`: matches can't span multiple lines."],
    [
      "total(",
      true,
      'Unable to use `total(` as a regular expression: it has a "(" without its ")".',
    ],
    [
      "total)",
      true,
      'Unable to use `total)` as a regular expression: it has a ")" without its "(".',
    ],
    ["[a-z", true, 'Unable to use `[a-z` as a regular expression: it has a "[" without its "]".'],
    [
      "total\\",
      true,
      "Unable to use `total\\` as a regular expression: the last `\\` needs a character after it.",
    ],
    ["*.ts", true, "Unable to use `*.ts` as a regular expression."],
    [
      "total\\n",
      true,
      "Unable to use `total\\n` as a regular expression: matches can't include line breaks.",
    ],
  ])("explains why the search rejects %j (regex: %p)", async (text, regex, message) => {
    expect(await find(undefined, text, { regex })).toEqual({ ok: false, out: [], err: [message] });
  });

  test("identifies the missing bracket in a file pattern", async () => {
    expect((await find("[ab*", "total")).err).toEqual([
      'Unable to use pattern `[ab*`: it has a "[" without its "]".',
    ]);
  });
});
