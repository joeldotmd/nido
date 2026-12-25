import { Editor } from "@tiptap/react";
import { all } from "lowlight";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { pageExtensions } from "./page-schema";
import {
  choiceOf,
  KINDS,
  languageChoices,
  languageLabel,
  loadLanguages,
  matchingChoices,
  switchKind,
} from "./source-kinds";

beforeAll(async () => {
  await loadLanguages();
});

describe("the languages, loaded apart from the app's first script", () => {
  afterEach(() => {
    vi.resetModules();
  });

  it("name a code block's language as written, and list none, until they're loaded", async () => {
    vi.resetModules();
    const kinds = await import("./source-kinds");
    expect(kinds.languageLabel("ts")).toBe("ts");
    expect(kinds.languageLabel(null)).toBe("Plain text");
    expect(kinds.languageChoices()).toEqual([]);
    await kinds.loadLanguages();
    expect(kinds.languageLabel("ts")).toBe("TypeScript");
    expect(kinds.languageChoices()[0]?.label).toBe("Plain text");
  });
});

describe("the kinds and languages a block can switch to", () => {
  it("lists Math and Diagram, then Plain text and every language lowlight has, A to Z", () => {
    expect(KINDS.map((choice) => choice.label)).toEqual(["Math", "Diagram"]);
    const names = languageChoices().map((choice) => choice.label);
    expect(names[0]).toBe("Plain text");
    const rest = names.slice(1);
    const order = new Intl.Collator("en", { sensitivity: "base", ignorePunctuation: true });
    expect(rest).toEqual([...rest].sort(order.compare));
    // Every grammar but plain text, which is Plain text above.
    expect(rest).toHaveLength(Object.keys(all).length - 1);
    for (const name of ["TypeScript", "Python", "C++", "C#", "Haskell", "Dockerfile", "PHP"]) {
      expect(rest).toContain(name);
    }
    expect(new Set(names).size).toBe(names.length);
  });

  it("names a code block's language, by lowlight's names for it, and one it doesn't know as written", () => {
    expect(languageLabel(null)).toBe("Plain text");
    expect(languageLabel("")).toBe("Plain text");
    expect(languageLabel("txt")).toBe("Plain text");
    expect(languageLabel("typescript")).toBe("TypeScript");
    expect(languageLabel("ts")).toBe("TypeScript");
    expect(languageLabel("PY")).toBe("Python");
    expect(languageLabel("sh")).toBe("Bash");
    expect(languageLabel("yml")).toBe("YAML");
    expect(languageLabel("c++")).toBe("C++");
    expect(languageLabel("hs")).toBe("Haskell");
    expect(languageLabel("made-up")).toBe("made-up");
  });

  it("finds names holding the letters typed, in the list's order", () => {
    expect(matchingChoices("py")[0]?.label).toBe("Python");
    expect(matchingChoices("typescr").map((choice) => choice.label)).toEqual(["TypeScript"]);
    expect(matchingChoices("a").map((choice) => choice.label)).toContain("Math");
    expect(matchingChoices("zzz")).toEqual([]);
    expect(matchingChoices("  ")).toEqual([...KINDS, ...languageChoices()]);
  });

  it("finds a language by a short name lowlight has for it, that one first", () => {
    expect(matchingChoices("ts")[0]?.label).toBe("TypeScript");
    expect(matchingChoices("cpp")[0]?.label).toBe("C++");
    expect(matchingChoices("yml")[0]?.label).toBe("YAML");
    expect(matchingChoices("YML")[0]?.label).toBe("YAML");
    expect(matchingChoices("js")[0]?.label).toBe("JavaScript");
  });

  it("knows the choice a block has now, or none for a language it doesn't list", () => {
    expect(choiceOf({ type: "code", language: "ts" })?.label).toBe("TypeScript");
    expect(choiceOf({ type: "code", language: null })?.label).toBe("Plain text");
    expect(choiceOf({ type: "code", language: "haskell" })?.label).toBe("Haskell");
    expect(choiceOf({ type: "code", language: "made-up" })).toBeNull();
    expect(choiceOf({ type: "fence", name: "math" })?.label).toBe("Math");
    expect(choiceOf({ type: "fence", name: "Mermaid" })?.label).toBe("Diagram");
    expect(choiceOf({ type: "fence", name: "csv-table" })).toBeNull();
  });
});

describe("switching a block's kind", () => {
  let editor: Editor | undefined;
  afterEach(() => {
    editor?.destroy();
    editor = undefined;
  });

  function editing(block: Record<string, unknown>) {
    editor = new Editor({
      extensions: pageExtensions(),
      content: { type: "doc", content: [block] },
    });
    return editor;
  }

  const KEEP = { key: "b0", blockId: "0192f0c8-7b1a-7c3e-9d2f-0123456789ab" };

  it("a Math block picked as Python becomes a code block with its text, key and ID", () => {
    const shown = editing({
      type: "opaque",
      attrs: { ...KEEP, label: "Math", name: "math" },
      content: [{ type: "text", text: "x = 1" }],
    });
    shown.view.dispatch(switchKind(shown.state, 0, matchingChoices("Python")[0]!));
    const node = shown.state.doc.child(0);
    expect(node.type.name).toBe("nidoCode");
    expect(node.attrs).toMatchObject({ ...KEEP, language: "python" });
    expect(node.textContent).toBe("x = 1");
  });

  it("a code block picked as Diagram becomes a fence named mermaid, labelled Diagram", () => {
    const shown = editing({
      type: "nidoCode",
      attrs: { ...KEEP, language: "ts" },
      content: [{ type: "text", text: "graph TD" }],
    });
    shown.view.dispatch(switchKind(shown.state, 0, KINDS[1]!));
    const node = shown.state.doc.child(0);
    expect(node.type.name).toBe("opaque");
    expect(node.attrs).toMatchObject({ ...KEEP, label: "Diagram", name: "mermaid" });
    expect(node.textContent).toBe("graph TD");
  });

  it("Plain text takes the language away, and an empty block switches too", () => {
    const shown = editing({ type: "nidoCode", attrs: { ...KEEP, language: "ts" } });
    shown.view.dispatch(switchKind(shown.state, 0, languageChoices()[0]!));
    expect(shown.state.doc.child(0).attrs).toMatchObject({ ...KEEP, language: null });
  });

  it("changes nothing when the choice is the one it has now, named in another way too", () => {
    const code = editing({
      type: "nidoCode",
      attrs: { ...KEEP, language: "ts" },
      content: [{ type: "text", text: "x" }],
    });
    const typescript = matchingChoices("TypeScript")[0]!;
    expect(switchKind(code.state, 0, typescript).docChanged).toBe(false);
    const math = editing({
      type: "opaque",
      attrs: { ...KEEP, label: "Math", name: "math" },
      content: [{ type: "text", text: "x" }],
    });
    expect(switchKind(math.state, 0, KINDS[0]!).docChanged).toBe(false);
  });

  it("leaves a block with no picker as it is", () => {
    const shown = editing({ type: "paragraph", content: [{ type: "text", text: "x" }] });
    expect(switchKind(shown.state, 0, KINDS[0]!).docChanged).toBe(false);
    expect(switchKind(shown.state, 0, languageChoices()[1]!).docChanged).toBe(false);
  });

  it("is one undo step", () => {
    const shown = editing({
      type: "opaque",
      attrs: { ...KEEP, label: "Math", name: "math" },
      content: [{ type: "text", text: "x" }],
    });
    shown.view.dispatch(switchKind(shown.state, 0, KINDS[1]!));
    shown.commands.undo();
    expect(shown.state.doc.child(0).attrs).toMatchObject({ label: "Math", name: "math" });
  });
});
