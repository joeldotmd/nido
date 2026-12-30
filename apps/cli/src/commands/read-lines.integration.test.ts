import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createNidoPageDocument, moveToTrash } from "@nido/core";
import { buildSampleHome, temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import {
  runContentReadByIdCommand,
  runContentReadCommand,
  type ContentReadCommandDeps,
} from "./content-read.js";

const PAGE_ID = "019a4b2e-0000-7000-8000-0000000000c1";
const PAGE = createNidoPageDocument(PAGE_ID, "# Garden\n\nPlant the beans in May.\n");

let root = "";
let nest = "";
let outside = "";
let env: Record<string, string> = {};

beforeEach(async () => {
  configureCliColor("never");
  root = await mkdtemp(join(tmpdir(), "nido-cli-read-lines-"));
  const home = await buildSampleHome(join(root, "sample"), { variant: "demo" });
  nest = home.nests[0]!.path;
  env = await useTemporaryHome(temporaryLocatorEnv(join(root, "config")), home.homePath);
  await mkdir(join(nest, "garden"));
  await writeFile(join(nest, "garden", "page.md"), PAGE);
  outside = join(root, "outside");
  await mkdir(join(outside, "photos"), { recursive: true });
  const lines = Array.from({ length: 12 }, (_, index) => `line ${index + 1}\r\n`);
  await writeFile(join(outside, "cart.ts"), lines.join(""));
}, 15_000);

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function sink(overrides: Partial<ContentReadCommandDeps>) {
  const written: string[] = [];
  const errors: string[] = [];
  const deps = {
    write: (content: string) => written.push(content),
    print: (line: string) => written.push(`${line}\n`),
    printError: (line: string) => errors.push(line),
    iconMode: "none" as const,
    env,
    ...overrides,
  };
  return { deps, out: () => ({ written: written.join(""), errors }) };
}

async function read(
  path: string,
  [startLine, endLine]: [number, number],
  { rootPath = outside, ...overrides }: Partial<ContentReadCommandDeps> = {},
) {
  const { deps, out } = sink(overrides);
  const ok = await runContentReadCommand(
    path,
    { ...deps, rootPath },
    { lines: { startLine, endLine } },
  );
  return { ok, ...out() };
}

describe("nido read --lines", () => {
  test("preserves line endings in piped output and stops at the last line", async () => {
    expect(await read("cart.ts", [9, 10])).toEqual({
      ok: true,
      written: "line 9\r\nline 10\r\n",
      errors: [],
    });
    expect((await read("cart.ts", [12, 40])).written).toBe("line 12\r\n");
  });

  test("right-aligns line numbers in a terminal and pages long output", async () => {
    expect((await read("cart.ts", [9, 10], { interactive: true })).written).toBe(
      " 9  line 9\n10  line 10\n",
    );
    const paged: string[][] = [];
    await read("cart.ts", [1, 2], {
      interactive: true,
      shouldPage: () => true,
      page: async (lines) => void paged.push(lines),
    });
    expect(paged).toEqual([["1  line 1", "2  line 2"]]);
  });

  test("counts page properties when numbering lines", async () => {
    const fileLines = PAGE.split("\n");
    const line = fileLines.indexOf("Plant the beans in May.") + 1;
    const inNest = { rootPath: nest, interactive: true };
    expect((await read("garden", [line, line], inNest)).written).toBe(
      `${line}  Plant the beans in May.\n`,
    );
    expect((await read("garden", [1, 1], { rootPath: nest })).written).toBe(`${fileLines[0]}\n`);
  });

  test("reads the first line of a page by ID", async () => {
    const { deps, out } = sink({});
    const options = { lines: { startLine: 1, endLine: 1 } };
    expect(await runContentReadByIdCommand(PAGE_ID, { ...deps, env }, options)).toBe(true);
    expect(out()).toEqual({ written: "---\n", errors: [] });
  });

  test("reports when a file read by path or a page read by ID is in the trash", async () => {
    await writeFile(join(nest, "inbox", "draft.txt"), "one\ntwo\n");
    await moveToTrash(nest, "inbox/draft.txt", { authority: "local-cli" });
    await moveToTrash(nest, "garden", { authority: "local-cli" });

    const byPath = await read("inbox/draft.txt", [2, 2], { rootPath: nest });
    expect(byPath).toMatchObject({ ok: true, written: "two\n" });
    expect(byPath.errors).toHaveLength(1);
    expect(byPath.errors[0]).toStartWith("`inbox/draft.txt` is in the trash.");

    const { deps, out } = sink({});
    const options = { lines: { startLine: 1, endLine: 1 } };
    expect(await runContentReadByIdCommand(PAGE_ID, { ...deps, env }, options)).toBe(true);
    expect(out().written).toBe("---\n");
    expect(out().errors[0]).toStartWith("`garden` is in the trash.");
  });

  test("explains why a range is unavailable and writes nothing to stdout", async () => {
    await writeFile(join(outside, "photo.jpg"), new Uint8Array([0xff, 0xd8, 0x00]));
    await writeFile(join(outside, "notes.txt"), "");
    const cases: [path: string, range: [number, number], message: string][] = [
      ["cart.ts", [300, 300], "Unable to read line 300 of `cart.ts`: that line doesn't exist."],
      [
        "cart.ts",
        [300, 310],
        "Unable to read lines 300-310 of `cart.ts`: those lines don't exist.",
      ],
      ["photos", [1, 2], "The folder `photos` has no page."],
      ["photo.jpg", [1, 2], "`photo.jpg` isn't a text file."],
      ["notes.txt", [1, 1], "`notes.txt` is empty."],
      ["gone.txt", [1, 1], "Unable to read `gone.txt`: it doesn't exist."],
    ];
    for (const [path, range, message] of cases) {
      expect(await read(path, range)).toEqual({ ok: false, written: "", errors: [message] });
    }
  });
});
