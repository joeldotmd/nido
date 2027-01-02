import { syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { syntaxHighlighter } from "@nido/ui/syntax";
import { TooltipProvider } from "@nido/ui";
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadSourceLanguage } from "./source-language";
import { changedStretch, matchStarts, SourceViewer, type SourcePlace } from "./SourceViewer";

let view: EditorView | null = null;
afterEach(() => {
  cleanup();
  view?.dom.remove();
  view?.destroy();
  view = null;
});

/** Shows `doc` in `language`, as the viewer does. */
async function show(language: string, doc: string) {
  view = new EditorView({
    parent: document.body,
    doc,
    extensions: [syntaxHighlighting(syntaxHighlighter), await loadSourceLanguage(language)],
  });
  return view;
}

/** Pair each highlighted token with its color. */
const colors = () =>
  [...document.querySelectorAll(".cm-content [class*=nido-syntax-]")].map(
    ({ textContent, className }) => [textContent, className.replace("nido-syntax-", "")],
  );

describe("loadSourceLanguage", () => {
  it("colors TypeScript keywords and strings using the grammar", async () => {
    await show("ts", 'const name = "Nido";');
    await vi.waitFor(() =>
      expect(colors()).toEqual(
        expect.arrayContaining([
          ["const", "keyword"],
          ['"Nido"', "string"],
        ]),
      ),
    );
  });

  it("colors keywords and comments with a line-by-line parser", async () => {
    await show("dockerfile", "FROM node\n# base\n");
    await vi.waitFor(() => expect(colors()).toContainEqual(["FROM", "keyword"]));
    await vi.waitFor(() => expect(colors()).toContainEqual(["# base", "comment"]));
  });

  it("leaves unknown languages plain", async () => {
    await show("txt", "const name = 1;");
    expect(colors()).toEqual([]);
  });

  it("uses Shiki for GraphQL until the file exceeds 100,000 characters", async () => {
    const shown = await show("graphql", "type Page { title: String }");
    await vi.waitFor(() => expect(colors()).toContainEqual(["type", "keyword"]), {
      timeout: 10_000,
    });
    shown.dispatch({ changes: { from: 0, insert: "# padding\n".repeat(10_001) } });
    expect(colors()).toEqual([]);
  });
});

describe("changedStretch", () => {
  it("replaces only what changed", () => {
    expect(changedStretch("one\ntwo\nthree", "one\n2\nthree")).toEqual({
      from: 4,
      to: 7,
      insert: "2",
    });
    expect(changedStretch("aa", "aaa")).toEqual({ from: 2, to: 2, insert: "a" });
    expect(changedStretch("aaa", "aa")).toEqual({ from: 2, to: 3, insert: "" });
    expect(changedStretch("same", "same")).toBeNull();
  });
});

describe("matchStarts", () => {
  it("ignores case and treats special characters literally", () => {
    expect(matchStarts("call(a.b)", "call(a.b); CALL(A.B); call(a-b)")).toEqual([0, 11]);
    expect(matchStarts("\\d[0]/*", "7 \\d[0]/*")).toEqual([2]);
    expect(matchStarts("É", "café")).toEqual([3]);
    expect(matchStarts("", "text")).toEqual([]);
  });
});

describe("the line in the address", () => {
  const text = "one\ntwo\nthree";
  /** Shows the viewer at `line`, with the place kept by its tab, and gives its editor. */
  function open(line: number | null, tab: { kept: SourcePlace | null } = { kept: null }) {
    const place = { kept: () => tab.kept, keep: (next: SourcePlace) => void (tab.kept = next) };
    const tree = (at: number | null) =>
      createElement(
        TooltipProvider,
        null,
        createElement(SourceViewer, { source: text, place, line: at }),
      );
    const { rerender } = render(tree(line));
    const shown = EditorView.findFromDOM(screen.getByLabelText("Source viewer"))!;
    const selected = () => {
      const { from, to } = shown.state.selection.main;
      return shown.state.sliceDoc(from, to);
    };
    return { shown, selected, goTo: (at: number | null) => rerender(tree(at)) };
  }

  it("is selected, and so is the next one the address names", () => {
    const { selected, goTo } = open(2);
    expect(selected()).toBe("two");
    goTo(1);
    expect(selected()).toBe("one");
    // Past the end, the last line.
    goTo(99);
    expect(selected()).toBe("three");
  });

  it("leaves the reader's place alone when the tab shows again", () => {
    const tab: { kept: SourcePlace | null } = { kept: null };
    const { shown } = open(2, tab);
    shown.dispatch({ selection: { anchor: 9 } });
    cleanup();
    const again = open(2, tab);
    expect(again.shown.state.selection.main.from).toBe(9);
    expect(again.selected()).toBe("");
  });
});
