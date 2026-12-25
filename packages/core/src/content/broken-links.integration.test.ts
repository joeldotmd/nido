import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createId } from "../utils/id.js";
import { findBrokenLinks } from "./broken-links.js";
import { mdastParser } from "./markdown/mdast-parser.js";
import { createNidoPageDocument } from "./page-metadata.js";

const made: string[] = [];
afterEach(async () => {
  await Promise.all(made.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function nestWith(files: Record<string, string | Uint8Array>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "nido-broken-links-"));
  made.push(root);
  await mkdir(join(root, ".nido"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

describe("findBrokenLinks", () => {
  test("lists only the links that reach nothing, with their file, line and reason", async () => {
    const planId = createId();
    const root = await nestWith({
      "projects/nido/plan.md": createNidoPageDocument(planId, "# Plan\n"),
      "projects/nido/img.png": new Uint8Array([1, 2, 3]),
      "concepts/a.md": "A\n",
      // A bare name finds Pages with an ID.
      "concepts/twin.md": createNidoPageDocument(createId(), "One\n"),
      "archive/twin.md": createNidoPageDocument(createId(), "Two\n"),
      "projects/nido/notes/page.md": [
        "# Notes",
        "",
        "[[projects/nido/plan|Plan]] [[../plan]] [[plan]] [[concepts/a#Top]]",
        "[a](../../../concepts/a.md) [top](/concepts/a.md) ![img](../img.png)",
        `[moved](gone.md "nido:${planId}") [site](https://example.com) [here](#notes)`,
        "",
        "| Page |",
        "| --- |",
        "| [[projects/nido/plan\\|Plan]] |",
        "",
        "`[[in/code]]`",
        "",
        "```",
        "[[in/a/block]]",
        "```",
        "",
      ].join("\n"),
      "index.md": [
        "---",
        'author: "[[Nobody]]"',
        "---",
        "[[projects/old/plan|Old]]",
        "",
        "[gone](missing.md) [up](../outside.md) [[twin]] [run](javascript:alert)",
        "![lost](pictures/lost.png)",
        "",
      ].join("\n"),
    });

    const report = await findBrokenLinks(root);
    expect(report.unchecked).toEqual([]);
    expect(report.links).toEqual([
      { path: "index.md", line: 4, link: "[[projects/old/plan|Old]]", reason: "not-found" },
      { path: "index.md", line: 6, link: "[gone](missing.md)", reason: "not-found" },
      { path: "index.md", line: 6, link: "[up](../outside.md)", reason: "outside-nest" },
      { path: "index.md", line: 6, link: "[[twin]]", reason: "ambiguous" },
      { path: "index.md", line: 6, link: "[run](javascript:alert)", reason: "unsafe-scheme" },
      { path: "index.md", line: 7, link: "![lost](pictures/lost.png)", reason: "not-found" },
    ]);
  });

  test("the same link written in two folders is checked from each folder", async () => {
    const root = await nestWith({
      "one/a.md": "A\n",
      "one/index.md": "[a](a.md) [[a]]\n",
      "two/index.md": "[a](a.md) [[a]]\n",
    });
    expect((await findBrokenLinks(root)).links).toEqual([
      { path: "two/index.md", line: 1, link: "[a](a.md)", reason: "not-found" },
      { path: "two/index.md", line: 1, link: "[[a]]", reason: "not-found" },
    ]);
  });

  test("a Nest without broken links gives an empty list", async () => {
    const root = await nestWith({ "a.md": "[[b]]\n", "b.md": "B\n", "c.md": "No links\n" });
    expect(await findBrokenLinks(root)).toEqual({ links: [], unchecked: [] });
  });

  test("a file that isn't UTF-8 is listed as unchecked", async () => {
    const root = await nestWith({
      "latin.md": new Uint8Array([...Buffer.from("[[nowhere]] "), 0xff, 0x0a]),
      "ok.md": "[[nowhere]]\n",
    });
    expect(await findBrokenLinks(root)).toEqual({
      links: [{ path: "ok.md", line: 1, link: "[[nowhere]]", reason: "not-found" }],
      unchecked: [{ path: "latin.md", reason: "not-utf8" }],
    });
  });

  test("a bare URL after a `[` that never closes doesn't stop the check", async () => {
    const root = await nestWith({ "notes.md": "[todo https://example.com\n\n[[nowhere]]\n" });
    expect(await findBrokenLinks(root)).toEqual({
      links: [{ path: "notes.md", line: 3, link: "[[nowhere]]", reason: "not-found" }],
      unchecked: [],
    });
  });

  test("a file the parser fails on is listed as unchecked, and the rest are still checked", async () => {
    const root = await nestWith({ "bad.md": "[[nowhere]] fails\n", "ok.md": "[[nowhere]]\n" });
    const parser = {
      parse(source: string, bodyStart: number) {
        if (source.includes("fails")) throw new Error("Markdown text node has no source position");
        return mdastParser.parse(source, bodyStart);
      },
    };
    expect(await findBrokenLinks(root, { parser })).toEqual({
      links: [{ path: "ok.md", line: 1, link: "[[nowhere]]", reason: "not-found" }],
      unchecked: [{ path: "bad.md", reason: "unreadable" }],
    });
  });
});
