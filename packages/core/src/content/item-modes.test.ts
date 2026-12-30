import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { addressKind } from "../addresses/item-address.js";
import type { ItemMode } from "./content-contract.js";
import { addressModes, itemModes, PAGE_MODE_AVAILABLE } from "./item-modes.js";
import { mediaInfoFor } from "./media-types.js";

const file = (name: string) => itemModes({ kind: "file" }, mediaInfoFor(name));
const page: ItemMode[] = PAGE_MODE_AVAILABLE ? ["page"] : [];

describe("item modes", () => {
  test("Page folders always offer Contents, and standalone Markdown doesn't", () => {
    expect(itemModes({ kind: "page", pageRepresentation: "page-container" })).toEqual({
      modes: [...page, "contents", "source"],
      preview: null,
    });
    expect(itemModes({ kind: "page", pageRepresentation: "standalone-markdown" })).toEqual({
      modes: [...page, "source"],
      preview: null,
    });
  });

  test("a Collection opens as one, and offers a page folder's modes too", () => {
    expect(
      itemModes({ kind: "page", pageRepresentation: "page-container", collection: true }),
    ).toEqual({ modes: ["collection", ...page, "contents", "source"], preview: null });
    // A file has no pages inside it, whatever its frontmatter says.
    expect(
      itemModes({ kind: "page", pageRepresentation: "standalone-markdown", collection: true }),
    ).toEqual({ modes: [...page, "source"], preview: null });
  });

  test("folders show their contents", () => {
    expect(itemModes({ kind: "container" })).toEqual({ modes: ["contents"], preview: null });
  });

  test("text shows as Source; SVG and HTML open in Preview and offer Source too", () => {
    expect(file("notes.txt")).toEqual({ modes: ["source"], preview: "text" });
    expect(file("logo.svg")).toEqual({ modes: ["preview", "source"], preview: "svg" });
    expect(file("index.html")).toEqual({ modes: ["preview", "source"], preview: "html" });
  });

  test("media shows in the Preview, and anything else as text in Source", () => {
    expect(file("photo.png")).toEqual({ modes: ["preview"], preview: "image" });
    expect(file("report.pdf")).toEqual({ modes: ["preview"], preview: "pdf" });
    for (const name of ["README", "Makefile", "todo.xyz"]) {
      expect(file(name)).toEqual({ modes: ["source"], preview: "text" });
    }
  });

  test("references, symlinks and unsupported items show as a card", () => {
    for (const kind of ["reference", "symlink", "invalid-reference", "unsupported"] as const) {
      expect(itemModes({ kind })).toEqual({ modes: ["preview"], preview: "card" });
    }
  });
});

describe("address modes", () => {
  const guess = (title: string) => addressModes("f", title);

  test("guess a file's modes from its address's title by Core's rule", () => {
    expect(guess("script-ts")).toEqual(file("script.ts"));
    expect(guess("script-ts")?.modes[0]).toBe("source");
    expect(guess("sample-png")).toEqual({ modes: ["preview"], preview: "image" });
    expect(guess("Dockerfile-dev")).toEqual({ modes: ["source"], preview: "text" });
    expect(guess("gitignore")).toEqual({ modes: ["source"], preview: "text" });
    expect(guess("env-local")).toEqual({ modes: ["source"], preview: "text" });
  });

  test("take a full name as it is", () => {
    expect(guess("notes.test.ts")).toEqual(file("notes.test.ts"));
    expect(guess("Dockerfile")).toEqual(file("Dockerfile"));
  });

  test("guess plain text for a name Core's rule doesn't know, as Core gives it", () => {
    expect(guess("Makefile")).toEqual(file("Makefile"));
    expect(guess("release-notes")).toEqual({ modes: ["source"], preview: "text" });
    expect(guess("")).toEqual({ modes: ["source"], preview: "text" });
  });

  test("still try a title's other readings before plain text", () => {
    expect(guess("photo-png")).toEqual({ modes: ["preview"], preview: "image" });
    expect(guess("gitignore")).toEqual({ modes: ["source"], preview: "text" });
  });

  test("tell a Markdown file's Page from a Page folder by its name", () => {
    expect(addressModes("p", "quick-note-md")).toEqual(
      itemModes({ kind: "page", pageRepresentation: "standalone-markdown" }),
    );
    expect(addressModes("p", "quick-note.md")?.modes).toEqual([...page, "source"]);
    expect(addressModes("p", "general-project")).toEqual(
      itemModes({ kind: "page", pageRepresentation: "page-container" }),
    );
  });

  test("give folders and references their only modes", () => {
    expect(addressModes("d", "samples")).toEqual(itemModes({ kind: "container" }));
    expect(addressModes(addressKind("reference"), "health-nido-ref")).toEqual(
      itemModes({ kind: "reference" }),
    );
  });

  test("are unknown for an address without a kind Nido gives", () => {
    expect(addressModes(undefined, "script-ts")).toBeNull();
    expect(addressModes("x", "script-ts")).toBeNull();
  });
});

// The Web bundles both modules. Only the pure media helpers may remain as runtime imports.
test("imports nothing but types and the media types", () => {
  for (const name of ["./item-modes.ts", "./media-types.ts"]) {
    const source = readFileSync(new URL(name, import.meta.url), "utf8");
    const code = source
      .replace(/^import type \{[^}]*\} from "[^"]+";$/gm, "")
      .replace(/^import \{[^}]*\} from "\.\/media-types\.js";$/gm, "");
    expect(code).not.toMatch(
      /^\s*import\b|^\s*export\s*(?:type\s*)?(?:\*(?:\s*as\s+\w+)?|\{[^}]*\})\s*from\b|\bimport\s*\(|\brequire\s*\(/m,
    );
  }
});
