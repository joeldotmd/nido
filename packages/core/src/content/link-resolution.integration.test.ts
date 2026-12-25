import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSampleHome, type SampleNest } from "../testing/sample-home.js";
import type { LinkFragment, LinkTarget } from "./content-contract.js";
import { buildIdMap, type IdMap } from "./id-map.js";
import { resolveLink, type LinkReference } from "./link-resolution.js";

const TOUR = "resources/syntax-tour/page.md";
const BLOCK_ID = "019a4b2e-0000-7000-8000-0000000000b1";
const UNKNOWN_ID = "019a4b2e-0000-7000-8000-0000000000ff";

let dir = "";
let nest: SampleNest;
let idMap: IdMap;
let healthId = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-link-resolution-"));
  nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
  healthId = nest.pageIds["areas/health"]!;
  await writeFile(join(nest.path, "resources", "my notes.md"), "Spaces.\n");
  // A folder and a Markdown file of the same name: a wiki link can't choose.
  await mkdir(join(nest.path, "inbox", "plans"));
  await writeFile(join(nest.path, "inbox", "plans.md"), "Plans.\n");
  idMap = await buildIdMap(nest.path, { fresh: true });
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const markdown = (href: string, title: string | null = null): LinkReference => ({
  kind: "markdown",
  href,
  title,
});
const wiki = (target: string): LinkReference => ({ kind: "wiki", target });
const resolve = (link: LinkReference, pagePath = TOUR) =>
  resolveLink(nest.path, pagePath, link, { nestId: nest.id, idMap });
const item = (
  path: string,
  id: string | null,
  fragment: LinkFragment | null = null,
): LinkTarget => ({
  kind: "item",
  nestId: nest.id,
  path,
  id,
  fragment,
});

describe("resolving a link's scheme", () => {
  type Reason = Extract<LinkTarget, { kind: "broken" }>["reason"];
  const brokenAs = (reason: Reason, href: string): LinkTarget => ({
    kind: "broken",
    reason,
    raw: href,
  });

  test("a link of any scheme Nido doesn't block is external", async () => {
    for (const href of [
      "https://example.com/a",
      "HTTP://example.com",
      "mailto:me@example.com",
      "tel:+15551234567",
      "obsidian://open?vault=a",
      "slack://channel?id=1",
      "vscode://file/a.ts",
      "ftp://x",
    ]) {
      expect(await resolve(markdown(href))).toEqual({ kind: "external", href });
    }
  });

  test("javascript:, data: and vbscript: links run code, so they stay broken", async () => {
    for (const href of ["javascript:alert(1)", "data:text/html,x", "vbscript:msgbox(1)"]) {
      expect(await resolve(markdown(href))).toEqual(brokenAs("unsafe-scheme", href));
    }
  });

  test("Windows tools that have run code from a link in known attacks stay broken", async () => {
    for (const href of [
      "ms-msdt:/id PCWDiagnostic /skip force",
      "search-ms:query=x&crumb=location:\\\\host\\share",
      "search:query=x",
      "ms-officecmd:{}",
      "ms-appinstaller:?source=https://example.com/a.appinstaller",
      "ms-cxh:x",
      "ms-cxh-full:x",
      " ms-\tmsdt:x",
    ]) {
      expect(await resolve(markdown(href))).toEqual(brokenAs("unsafe-scheme", href));
    }
  });

  test("links that open a document in an Office app stay broken, with their own reason", async () => {
    for (const href of [
      "ms-word:ofe|u|https://example.com/a.docx",
      "MS-Excel:ofv|u|https://example.com/a.xlsx",
      "ms-powerpoint:ofe|u|https://example.com/a.pptx",
      "ms-visio:ofe|u|https://example.com/a.vsdx",
      "ms-access:ofv|u|https://example.com/a.accdb",
      "ms-project:ofe|u|https://example.com/a.mpp",
      "ms-publisher:ofe|u|https://example.com/a.pub",
      "ms-infopath:ofe|u|https://example.com/a.xsn",
      "ms-spd:ofe|u|https://example.com/a",
      "\u0001MS-Visio:ofe|u|https://example.com/a.vsdx",
      "ms-pub\nlisher:x",
      " ms-\tword:x",
    ]) {
      expect(await resolve(markdown(href))).toEqual(brokenAs("office-app", href));
    }
  });

  test("a link that runs code is caught however a browser would still read it", async () => {
    for (const href of [
      "JavaScript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "  javascript:alert(1)",
      "\u0001\u001fjavascript:alert(1)",
      "java\tscript:alert(1)",
      "java\nscript:alert(1)",
      "jav\r\nascript:alert(1)",
      "\tjava\tscript\t:alert(1)",
      "javascript:alert(1)\u0000 ",
      "DaTa:text/html,x",
      " d\na\tta:text/html,x",
      "\tVB\nScript:msgbox(1)",
    ]) {
      expect(await resolve(markdown(href))).toEqual(brokenAs("unsafe-scheme", href));
    }
  });

  test("a scheme a browser doesn't read as one isn't one", async () => {
    // Percent-encoding, other characters in the scheme and spaces beyond ASCII's make it a path.
    for (const href of [
      "java%73cript:alert(1)",
      "java script:alert(1)",
      "1javascript:alert(1)",
      "\u00a0javascript:alert(1)",
      "\u200bjavascript:alert(1)",
      "java\u017fcript:alert(1)",
      "\u212aabc:x",
    ]) {
      expect(await resolve(markdown(href))).toEqual(brokenAs("not-found", href));
    }
  });

  test("a file: link is broken, because the browser blocks it", async () => {
    for (const href of ["file:///home/me/a.pdf", "FILE://server/share", " fi\tle:///a"]) {
      expect(await resolve(markdown(href))).toEqual(brokenAs("local-file", href));
    }
  });

  test("a Windows drive path is a file on this computer, like a file: link", async () => {
    for (const href of ["C:/Users/me/a.pdf", "C:\\a.pdf", "d:notes.txt", " c\t:/a"]) {
      expect(await resolve(markdown(href))).toEqual(brokenAs("local-file", href));
    }
  });
});

describe("resolving a Markdown link's path", () => {
  test("resolves from the Page's folder, and gives the item's ID", async () => {
    expect(await resolve(markdown("../../areas/health"))).toEqual(item("areas/health", healthId));
    expect(await resolve(markdown("../../areas/health/page.md"))).toEqual(
      item("areas/health", healthId),
    );
  });

  test("a standalone Markdown file's folder is the one holding it", async () => {
    expect(await resolve(markdown("tagged-note.md"), "inbox/quick-note.md")).toEqual(
      item("inbox/tagged-note.md", null),
    );
  });

  test("a leading slash starts from the Nest's top", async () => {
    expect(await resolve(markdown("/areas/health"))).toEqual(item("areas/health", healthId));
  });

  test("is URL-decoded", async () => {
    expect(await resolve(markdown("../my%20notes.md"))).toEqual(
      item("resources/my notes.md", null),
    );
    expect(await resolve(markdown("../%E0%A4%A"))).toMatchObject({ reason: "not-found" });
  });

  test("an item without an ID resolves with a null ID", async () => {
    expect(await resolve(markdown("../manual-page"))).toEqual(item("resources/manual-page", null));
  });

  test("a missing item is not found, and leaving the Nest is outside it", async () => {
    expect(await resolve(markdown("missing.md"))).toEqual({
      kind: "broken",
      reason: "not-found",
      raw: "missing.md",
    });
    expect(await resolve(markdown("../../../outside.md"))).toMatchObject({
      reason: "outside-nest",
    });
  });
});

describe("resolving Nido's own files", () => {
  test("the .nido folder is never a target", async () => {
    expect(await resolve(markdown("../../.nido"))).toMatchObject({ reason: "not-found" });
    expect(await resolve(wiki(".nido"))).toMatchObject({ reason: "not-found" });
  });
});

describe("resolving by Nido's hidden ID", () => {
  test("the ID wins over a stale path", async () => {
    expect(await resolve(markdown("../../old/health", `nido:${healthId}`))).toEqual(
      item("areas/health", healthId),
    );
  });

  test("an unknown ID falls back to the path, else the link is not found", async () => {
    expect(await resolve(markdown("../../areas/health", `nido:${UNKNOWN_ID}`))).toEqual(
      item("areas/health", healthId),
    );
    expect(await resolve(markdown("../../old/health", `nido:${UNKNOWN_ID}`))).toMatchObject({
      reason: "not-found",
    });
  });

  test("a title that isn't exactly nido:<UUIDv7> is an ordinary title", async () => {
    expect(await resolve(markdown("../../old/health", `nido: ${healthId}`))).toMatchObject({
      reason: "not-found",
    });
  });
});

describe("resolving fragments", () => {
  test("a fragment alone stays on the Page", async () => {
    expect(await resolve(markdown("#goals"))).toEqual({
      kind: "fragment",
      fragment: { kind: "heading", anchor: "goals" },
    });
    expect(await resolve(markdown(`#${BLOCK_ID}`))).toEqual({
      kind: "fragment",
      fragment: { kind: "block", blockId: BLOCK_ID },
    });
  });

  test("a heading anchor is URL-decoded and kept even when the target lacks it", async () => {
    expect(await resolve(markdown("../../areas/health#caf%C3%A9"))).toEqual(
      item("areas/health", healthId, { kind: "heading", anchor: "café" }),
    );
    expect(await resolve(markdown("../../areas/health#no-such-heading"))).toEqual(
      item("areas/health", healthId, { kind: "heading", anchor: "no-such-heading" }),
    );
  });

  test("an ID link keeps its fragment", async () => {
    expect(await resolve(markdown(`../../old#${BLOCK_ID}`, `nido:${healthId}`))).toEqual(
      item("areas/health", healthId, { kind: "block", blockId: BLOCK_ID }),
    );
  });
});

describe("resolving a wiki link", () => {
  test("tries a path from the Nest's top, with or without .md", async () => {
    expect(await resolve(wiki("areas/health"))).toEqual(item("areas/health", healthId));
    expect(await resolve(wiki("inbox/quick-note"))).toEqual(item("inbox/quick-note.md", null));
    expect(await resolve(wiki("inbox/quick-note.md"))).toEqual(item("inbox/quick-note.md", null));
  });

  test("then a path from the Page's folder", async () => {
    expect(await resolve(wiki("../manual-page"))).toEqual(item("resources/manual-page", null));
  });

  test("then a unique Page name", async () => {
    expect(await resolve(wiki("health"))).toEqual(item("areas/health", healthId));
  });

  test("two matches at the first level that matches are ambiguous", async () => {
    expect(await resolve(wiki("notes"))).toEqual({
      kind: "broken",
      reason: "ambiguous",
      raw: "notes",
    });
    expect(await resolve(wiki("inbox/plans"))).toMatchObject({ reason: "ambiguous" });
    // The top level matches once, so the Page names aren't tried.
    expect(await resolve(wiki("areas/notes"))).toMatchObject({ kind: "item", path: "areas/notes" });
  });

  test("a heading is made into its anchor", async () => {
    expect(await resolve(wiki("health#Sleep and Exercise"))).toEqual(
      item("areas/health", healthId, { kind: "heading", anchor: "sleep-and-exercise" }),
    );
    expect(await resolve(wiki("#Goals"))).toEqual({
      kind: "fragment",
      fragment: { kind: "heading", anchor: "goals" },
    });
  });

  test("a missing name is not found, and a path out of the Nest is outside it", async () => {
    expect(await resolve(wiki("nowhere"))).toMatchObject({ reason: "not-found" });
    expect(await resolve(wiki("../../../outside"))).toMatchObject({ reason: "outside-nest" });
    expect(await resolve(wiki("../missing"))).toMatchObject({ reason: "not-found" });
  });
});
