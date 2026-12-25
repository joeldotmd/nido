import { describe, expect, test } from "bun:test";
import { ContentInspectError, ContentReadError, type ContentReadResult } from "@nido/core";
import {
  readErrorMessage,
  runContentReadCommand,
  type ContentReadCommandDeps,
} from "./content-read.js";

function depsFor(result: ContentReadResult, overrides: Partial<ContentReadCommandDeps> = {}) {
  const written: string[] = [];
  const output: string[] = [];
  const errors: string[] = [];
  return {
    written,
    output,
    errors,
    deps: {
      rootPath: "/content",
      write: (content: string) => written.push(content),
      print: (line: string) => output.push(line),
      printError: (line: string) => errors.push(line),
      platform: "linux" as const,
      iconMode: "none" as const,
      read: async () => result,
      ...overrides,
    },
  };
}

describe("content read CLI", () => {
  test("writes semantic Page body without frontmatter", async () => {
    const fixture = depsFor({
      kind: "page",
      node: {
        kind: "page",
        path: "project",
        name: "project",
        parentPath: ".",
        system: false,
        representation: "page-container",
        pagePath: "project/page.md",
      },
      body: "# Project\n\nHello\n",
      source: "---\nnido: {}\n---\n# Project\n\nHello\n",
      metadata: null,
      issues: [],
      children: [],
    });

    expect(await runContentReadCommand("project", fixture.deps)).toBe(true);
    expect(fixture.written).toEqual(["# Project\n\nHello\n"]);
    expect(fixture.output).toEqual([]);
    expect(fixture.errors).toEqual([]);
  });

  test("renders Markdown preview for an interactive Page read", async () => {
    const fixture = depsFor(
      {
        kind: "page",
        node: {
          kind: "page",
          path: "notes.md",
          name: "notes.md",
          parentPath: ".",
          system: false,
          representation: "standalone-markdown",
          pagePath: "notes.md",
        },
        body: "# Notes\n\n**Hello**\n",
        source: "# Notes\n\n**Hello**\n",
        metadata: null,
        issues: [],
        children: [],
      },
      {
        interactive: true,
        columns: 72,
        colorEnabled: true,
        renderMarkdown: (markdown, options) =>
          "preview:" + options.columns + ":" + options.colors + ":" + markdown,
      },
    );

    expect(await runContentReadCommand("notes.md", fixture.deps)).toBe(true);
    expect(fixture.written).toEqual(["preview:72:true:# Notes\n\n**Hello**\n"]);
  });

  test("keeps Markdown raw in pipes and with --raw", async () => {
    const result: ContentReadResult = {
      kind: "page",
      node: {
        kind: "page",
        path: "notes.md",
        name: "notes.md",
        parentPath: ".",
        system: false,
        representation: "standalone-markdown",
        pagePath: "notes.md",
      },
      body: "# Notes\n",
      source: "# Notes\n",
      metadata: null,
      issues: [],
      children: [],
    };
    const piped = depsFor(result, {
      interactive: false,
      renderMarkdown: () => "should-not-render",
    });
    expect(await runContentReadCommand("notes.md", piped.deps)).toBe(true);
    expect(piped.written).toEqual(["# Notes\n"]);

    const raw = depsFor(result, {
      interactive: true,
      renderMarkdown: () => "should-not-render",
    });
    expect(await runContentReadCommand("notes.md", raw.deps, { raw: true })).toBe(true);
    expect(raw.written).toEqual(["# Notes\n"]);
  });

  test("terminates interactive --raw output cleanly when no final newline exists", async () => {
    const fixture = depsFor(
      {
        kind: "page",
        node: {
          kind: "page",
          path: "notes.md",
          name: "notes.md",
          parentPath: ".",
          system: false,
          representation: "standalone-markdown",
          pagePath: "notes.md",
        },
        body: "# Notes",
        source: "# Notes",
        metadata: null,
        issues: [],
        children: [],
      },
      { interactive: true },
    );

    expect(await runContentReadCommand("notes.md", fixture.deps, { raw: true })).toBe(true);
    expect(fixture.written).toEqual(["# Notes\n"]);
  });

  test("writes ordinary text file content exactly", async () => {
    const fixture = depsFor({
      kind: "file",
      node: {
        kind: "file",
        path: ".env",
        name: ".env",
        parentPath: ".",
        system: false,
      },
      content: { kind: "text", text: "PORT=3000\n" },
    });

    expect(await runContentReadCommand(".env", fixture.deps)).toBe(true);
    expect(fixture.written).toEqual(["PORT=3000\n"]);
  });

  test("pages long text through the shared pager boundary", async () => {
    const paged: string[][] = [];
    const fixture = depsFor(
      {
        kind: "file",
        node: {
          kind: "file",
          path: "notes.txt",
          name: "notes.txt",
          parentPath: ".",
          system: false,
        },
        content: { kind: "text", text: "one\ntwo\nthree\n" },
      },
      {
        shouldPage: () => true,
        page: async (lines) => {
          paged.push(lines);
        },
      },
    );

    expect(await runContentReadCommand("notes.txt", fixture.deps)).toBe(true);
    expect(fixture.written).toEqual([]);
    expect(paged).toEqual([["one", "two", "three", ""]]);
  });

  test("renders generated Container children using shared list formatting", async () => {
    const fixture = depsFor({
      kind: "container",
      node: {
        kind: "container",
        path: "planning",
        name: "planning",
        parentPath: ".",
        system: false,
      },
      presentation: {
        kind: "generated-container",
        children: [
          {
            kind: "page",
            path: "planning/roadmap.md",
            name: "roadmap.md",
            parentPath: "planning",
            system: false,
            representation: "standalone-markdown",
            pagePath: "planning/roadmap.md",
          },
        ],
        actions: { addPageContent: true, createChildPage: true },
      },
    });

    expect(await runContentReadCommand("planning", fixture.deps)).toBe(true);
    expect(fixture.output).toEqual(["roadmap.md  (Page)"]);
  });

  test("fails clearly for binary content", async () => {
    const fixture = depsFor({
      kind: "file",
      node: {
        kind: "file",
        path: "image.png",
        name: "image.png",
        parentPath: ".",
        system: false,
      },
      content: { kind: "unavailable", reason: "binary-or-unsupported-text-format" },
    });

    expect(await runContentReadCommand("image.png", fixture.deps)).toBe(false);
    expect(fixture.errors).toEqual([
      "Unable to show `image.png` as text: it's binary or not valid UTF-8.",
    ]);
  });
});

describe("read errors", () => {
  test("say why a path can't be read, without the error's log wording", () => {
    expect(
      readErrorMessage(
        new ContentInspectError("not-found", 'Content path does not exist: "x"'),
        "x",
      ),
    ).toBe("Unable to read `x`: it doesn't exist.");
    expect(
      readErrorMessage(
        new ContentInspectError("outside-root", 'Content path is a symlink: "l"'),
        "l",
      ),
    ).toBe("Unable to read `l`: it's outside the Nest or behind a symlink.");
    expect(
      readErrorMessage(
        new ContentReadError('Content entry is not readable: "l" (symlink)', "it's a symlink"),
        "l",
      ),
    ).toBe("Unable to read `l`: it's a symlink.");
    expect(
      readErrorMessage(
        new ContentInspectError("not-traversable", "Repository-internal content"),
        ".git/hooks",
      ),
    ).toBe("Unable to read `.git/hooks`: it can't be opened here.");
    const denied = Object.assign(new Error("EACCES: permission denied, open '/home/u/s'"), {
      code: "EACCES",
    });
    expect(readErrorMessage(denied, "secret.txt")).toBe(
      "Unable to read `secret.txt`: permission denied.",
    );
    // Errors already worded for people keep their words.
    expect(readErrorMessage(new Error("Unable to parse the Page."), "p.md")).toBe(
      "Unable to parse the Page.",
    );
  });
});
