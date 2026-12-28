import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrokenLinksReport } from "@nido/core";
import { runBrokenLinksCommand } from "./links.js";
import { configureCliColor } from "../ui/style.js";

beforeEach(() => {
  configureCliColor("never");
});

async function run(report: BrokenLinksReport | Error) {
  const out: string[] = [];
  const err: string[] = [];
  const ok = await runBrokenLinksCommand({
    nestRootPath: "/nest",
    print: (line) => out.push(line),
    printError: (line) => err.push(line),
    find: async () => {
      if (report instanceof Error) throw report;
      return report;
    },
  });
  return { ok, out, err };
}

describe("nido links --broken", () => {
  test("lists each broken link under its file, with its line, the link and why", async () => {
    const { ok, out, err } = await run({
      links: [
        { path: "index.md", line: 4, link: "[[projects/old/plan|Old]]", reason: "not-found" },
        { path: "index.md", line: 12, link: "[up](../outside.md)", reason: "outside-nest" },
        { path: "notes/a.md", line: 1, link: "[[twin]]", reason: "ambiguous" },
        { path: "notes/a.md", line: 2, link: "[run](javascript:x)", reason: "unsafe-scheme" },
        { path: "notes/a.md", line: 3, link: "[doc](file:///a.pdf)", reason: "local-file" },
        { path: "notes/a.md", line: 4, link: "[plan](ms-word:ofe|u|x)", reason: "office-app" },
      ],
      unchecked: [],
    });
    expect(ok).toBe(true);
    expect(err).toEqual([]);
    expect(out).toEqual([
      "Broken links: 6 broken links in 2 files",
      "",
      "index.md",
      "   4  [[projects/old/plan|Old]]  no item at this link",
      "  12  [up](../outside.md)  this link points outside the Nest",
      "",
      "notes/a.md",
      "  1  [[twin]]  more than one item matches this link",
      "  2  [run](javascript:x)  links that run code are not allowed due to security reasons",
      "  3  [doc](file:///a.pdf)  the browser blocks links to files on this computer",
      "  4  [plan](ms-word:ofe|u|x)  links that open Office apps are not allowed due to browser security reasons",
      "",
      "Broken links: 6 broken links in 2 files",
    ]);
  });

  test("says when there are none, and lists the files it couldn't check", async () => {
    const { ok, out } = await run({
      links: [],
      unchecked: [
        { path: "latin.md", reason: "not-utf8" },
        { path: "locked.md", reason: "unreadable" },
      ],
    });
    expect(ok).toBe(true);
    expect(out).toEqual([
      "No broken links.",
      "",
      "Not checked: 2 files",
      "  latin.md  Unsupported text encoding",
      "  locked.md  Unable to read file",
      "",
      "No broken links.",
    ]);
  });

  test("repeats the total after the files it couldn't check", async () => {
    const { out } = await run({
      links: [{ path: "a.md", line: 3, link: "[[gone]]", reason: "not-found" }],
      unchecked: [{ path: "latin.md", reason: "not-utf8" }],
    });
    expect(out).toEqual([
      "Broken links: 1 broken link in 1 file",
      "",
      "a.md",
      "  3  [[gone]]  no item at this link",
      "",
      "Not checked: 1 file",
      "  latin.md  Unsupported text encoding",
      "",
      "Broken links: 1 broken link in 1 file",
    ]);
  });

  test("says it once when there's nothing else to show", async () => {
    const { out } = await run({ links: [], unchecked: [] });
    expect(out).toEqual(["No broken links."]);
  });

  test("fails with the reason when the Nest can't be read", async () => {
    const { ok, out, err } = await run(new Error("Nest root must be an existing directory"));
    expect(ok).toBe(false);
    expect(out).toEqual([]);
    expect(err).toEqual([
      "Unable to check the Nest's links: Nest root must be an existing directory",
    ]);
  });

  describe("on a real Nest", () => {
    let root: string;
    beforeEach(async () => {
      root = await mkdtemp(join(tmpdir(), "nido-links-cli-"));
      await mkdir(join(root, ".nido"));
    });
    afterEach(async () => {
      await rm(root, { recursive: true, force: true });
    });

    test("counts a link that reaches nothing and leaves a working one out", async () => {
      await writeFile(join(root, "a.md"), "[[b]] [gone](gone.md)\n");
      await writeFile(join(root, "b.md"), "B\n");
      const out: string[] = [];
      expect(
        await runBrokenLinksCommand({
          nestRootPath: root,
          print: (line) => out.push(line),
          printError: () => {},
        }),
      ).toBe(true);
      expect(out).toEqual([
        "Broken links: 1 broken link in 1 file",
        "",
        "a.md",
        "  1  [gone](gone.md)  no item at this link",
        "",
        "Broken links: 1 broken link in 1 file",
      ]);
    });
  });
});
