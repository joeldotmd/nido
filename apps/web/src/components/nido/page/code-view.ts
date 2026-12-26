import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { codeLines, type CodeLines } from "@nido/ui/syntax";
import { NidoCode, pickLabel } from "./page-schema";
import { languageLabel, languagesLoaded, loadLanguages } from "./source-kinds";

/** A stretch of code and the class that colors it, by offset in the code. */
type Run = { from: number; to: number; className: string };

/**
 * Map token offsets to `nido-syntax-*` classes. Discard the runs if the total length,
 * including line breaks, differs from `code.length`. Equal lengths pass even if the text differs.
 */
export function colorRuns(lines: CodeLines, code: string): Run[] {
  const runs: Run[] = [];
  let offset = 0;
  lines.forEach((line, index) => {
    if (index > 0) offset += 1;
    for (const { content, color } of line) {
      const name = color?.match(/^var\(--syntax-([a-z]+)\)$/)?.[1];
      if (content.length > 0 && name !== undefined) {
        runs.push({ from: offset, to: offset + content.length, className: `nido-syntax-${name}` });
      }
      offset += content.length;
    }
  });
  return offset === code.length ? runs : [];
}

/** How long typing stops, in milliseconds, before the code typed in is colored. */
const TYPING_PAUSE = 150;

const colorsKey = new PluginKey<DecorationSet>("nidoCodeColors");

/** How many turns colors wait for the editor to read a cursor the browser moved. */
const CARET_WAITS = 5;

/** The parts of the browser's selection that say where it is. */
type ShownSelection = Pick<Selection, "anchorNode" | "anchorOffset" | "focusNode" | "focusOffset">;

/**
 * Whether the browser's selection in the Page, `shown`, is somewhere other than the editor's: moved
 * by a key the editor hasn't read yet.
 */
export function caretUnread(
  view: EditorView,
  shown: ShownSelection | null = view.dom.ownerDocument.getSelection(),
): boolean {
  if (!view.hasFocus() || !shown || shown.anchorNode === null || shown.focusNode === null) {
    return false;
  }
  if (!view.dom.contains(shown.anchorNode) || !view.dom.contains(shown.focusNode)) return false;
  try {
    const anchor = view.posAtDOM(shown.anchorNode, shown.anchorOffset);
    const head = view.posAtDOM(shown.focusNode, shown.focusOffset);
    return anchor !== view.state.selection.anchor || head !== view.state.selection.head;
  } catch {
    return false;
  }
}

type Found = { node: ProseMirrorNode; position: number };

/** Every code node in `doc` between `from` and `to`, with where it starts. */
function codeNodes(doc: ProseMirrorNode, from: number, to: number): Found[] {
  const found: Found[] = [];
  doc.nodesBetween(from, to, (node, position) => {
    if (node.type.name === "nidoCode") {
      found.push({ node, position });
      return false;
    }
    // Code sits only among blocks.
    return !node.isTextblock;
  });
  return found;
}

const allCode = (doc: ProseMirrorNode) => codeNodes(doc, 0, doc.content.size);

/** Where `after` differs from `before`, as positions in `after`; null where they're the same. */
function changedRange(before: ProseMirrorNode, after: ProseMirrorNode) {
  const from = before.content.findDiffStart(after.content);
  if (from === null) return null;
  const end = after.content.findDiffEnd(before.content);
  return { from, to: Math.max(from, end?.a ?? from) };
}

/**
 * Colors for code as the Page shows it, as a chat reply colors it (`codeLines` in
 * `@nido/ui/syntax`). Coloring runs off the editor's path and its classes land as decorations, so
 * the code stays text that can be typed in. Code typed in keeps its old colors, moved with the
 * text, until the new ones arrive. The classes read the theme's `--syntax-*` variables, so switching
 * themes changes the colors without highlighting the code again.
 */
function codeColors() {
  /** The runs for each language and code. */
  const colored = new Map<string, Run[]>();
  const asked = new Set<string>();
  let shownView: EditorView | null = null;
  let flushing = false;
  /** Code typed in, colored once typing pauses. */
  let typed = new Map<string, ProseMirrorNode>();
  let typing: ReturnType<typeof setTimeout> | undefined;

  const keyOf = (node: ProseMirrorNode) =>
    `${String(node.attrs.language)}\u0000${node.textContent}`;

  /** `set` with each of `nodes` whose colors have arrived drawn in them. */
  function withColors(set: DecorationSet, doc: ProseMirrorNode, nodes: Found[]) {
    let next = set;
    for (const { node, position } of nodes) {
      const runs = colored.get(keyOf(node));
      if (runs === undefined) continue;
      const start = position + 1;
      const decorations = runs.map((run) =>
        Decoration.inline(start + run.from, start + run.to, { class: run.className }),
      );
      // `find` also gives the decorations that only touch the block, such as the next code's.
      const end = position + node.nodeSize;
      const stale = next
        .find(position, end)
        .filter((decoration) => decoration.from >= position && decoration.to <= end);
      next = next.remove(stale).add(doc, decorations);
    }
    return next;
  }

  /** Draws the colors that have arrived, in one transaction for all of them. */
  function flush(waited = 0) {
    const view = shownView;
    if (view === null || view.isDestroyed) {
      flushing = false;
      return;
    }
    // A transaction that changes colors draws the editor's cursor again; one the browser moved
    // that the editor hasn't read yet, as just after Home, would go back. So it's read first.
    if (waited < CARET_WAITS && caretUnread(view)) {
      setTimeout(() => flush(waited + 1), 0);
      return;
    }
    flushing = false;
    view.dispatch(view.state.tr.setMeta(colorsKey, true).setMeta("addToHistory", false));
  }

  /** Keeps the colors that arrived for `key` and draws them soon, with any others. */
  function arrived(key: string, code: string, lines: CodeLines) {
    if (!asked.has(key)) return;
    colored.set(key, colorRuns(lines, code));
    if (flushing) return;
    flushing = true;
    setTimeout(() => flush(), 0);
  }

  function ask(node: ProseMirrorNode) {
    const { language } = node.attrs;
    const code = node.textContent;
    const key = keyOf(node);
    if (typeof language !== "string" || code === "" || colored.has(key) || asked.has(key)) return;
    asked.add(key);
    // Plain lines at once when the grammar or Shiki still has to load; the colors come later. A
    // language neither knows stays plain.
    const lines = codeLines(code, language, {}, (later) => arrived(key, code, later));
    if (lines.some((line) => line.some((token) => token.color !== undefined))) {
      arrived(key, code, lines);
    }
  }

  const askFor = (nodes: Found[]) => nodes.forEach(({ node }) => ask(node));

  /**
   * Once typing pauses: colors for the code typed in that's still in the Page, and none kept for
   * code that's gone, so each keystroke neither colors the block nor keeps its colors.
   */
  function afterTyping() {
    typing = undefined;
    const view = shownView;
    if (view === null || view.isDestroyed) return;
    const shown = new Set(allCode(view.state.doc).map(({ node }) => keyOf(node)));
    for (const key of colored.keys()) if (!shown.has(key)) colored.delete(key);
    for (const key of asked) if (!shown.has(key)) asked.delete(key);
    for (const [key, node] of typed) if (shown.has(key)) ask(node);
    typed = new Map();
  }

  return new Plugin<DecorationSet>({
    key: colorsKey,
    state: {
      init: () => DecorationSet.empty,
      apply(transaction: Transaction, set, before: EditorState, after: EditorState) {
        const next = set.map(transaction.mapping, transaction.doc);
        if (transaction.getMeta(colorsKey) === true) {
          return withColors(next, after.doc, allCode(after.doc));
        }
        const range = transaction.docChanged ? changedRange(before.doc, after.doc) : null;
        if (range === null) return next;
        return withColors(next, after.doc, codeNodes(after.doc, range.from, range.to));
      },
    },
    props: {
      decorations: (state) => colorsKey.getState(state),
    },
    view(view) {
      shownView = view;
      askFor(allCode(view.state.doc));
      return {
        update(updated, before) {
          const range = changedRange(before.doc, updated.state.doc);
          if (range === null) return;
          for (const { node } of codeNodes(updated.state.doc, range.from, range.to)) {
            typed.set(keyOf(node), node);
          }
          clearTimeout(typing);
          typing = setTimeout(afterTyping, TYPING_PAUSE);
        },
        destroy() {
          clearTimeout(typing);
          shownView = null;
        },
      };
    },
  });
}

/**
 * The code node drawn as a plain DOM node view, its code the text in the `<pre>`. A React node view
 * costs a portal per block, and Tiptap copies its map of React renderers for each one, which grows
 * with the square of the block count.
 */
export const CodeView = NidoCode.extend({
  addNodeView: () => (props) => {
    const { node } = props;
    const dom = document.createElement("div");
    // The node view's own element carries the block's attributes, as the plain node's does.
    for (const [name, value] of Object.entries(props.HTMLAttributes)) {
      if (typeof value === "string") dom.setAttribute(name, value);
    }
    dom.setAttribute("data-nido-code", "");
    const pre = document.createElement("pre");
    pre.className = "nido-code-block";
    const { language } = node.attrs;
    if (typeof language === "string") pre.dataset.language = language;
    // Code isn't prose: no spell check, and a phone keyboard leaves what's typed as typed.
    pre.setAttribute("spellcheck", "false");
    pre.setAttribute("autocapitalize", "off");
    pre.setAttribute("autocorrect", "off");
    const contentDOM = document.createElement("code");
    pre.append(contentDOM);
    // Its language at its top left, which opens the picker (`SourcePicker`).
    const label = document.createElement("span");
    label.className = "nido-source-kind";
    label.setAttribute("contenteditable", "false");
    pickLabel(label, props.view.editable);
    const written = typeof language === "string" ? language : null;
    label.textContent = languageLabel(written);
    // Named once the languages load, as written until then. None needs no name.
    if (written !== null && written.trim() !== "" && !languagesLoaded()) {
      loadLanguages().then(
        () => {
          label.textContent = languageLabel(written);
        },
        () => undefined,
      );
    }
    dom.append(label, pre);
    return {
      dom,
      contentDOM,
      // The code changes in place; other attributes draw the block anew.
      update: (updated) => updated.sameMarkup(node),
      // Whether the label is a button follows whether the Page can be edited (`pickLabel`), and
      // its name comes once the languages load.
      ignoreMutation: (mutation) =>
        mutation.type !== "selection" && label.contains(mutation.target),
    };
  },

  addProseMirrorPlugins() {
    return [codeColors()];
  },
});
