// Colors code shown without an editor (chat replies) with the editor's Lezer grammars, as lines of
// tokens. A token carries only a `--syntax-*` variable, so light and dark need no second pass.
import { TreeFragment, type Parser, type Tree } from "@lezer/common";
import { highlightTree } from "@lezer/highlight";
import { syntaxColors, syntaxHighlighter, type SyntaxColor } from "./highlighter";
import { findCodeLanguage, type CodeLanguage } from "./languages";

export type CodeToken = { content: string; color?: string };

/** One array of tokens per line of the code. */
export type CodeLines = CodeToken[][];

const parsers = new Map<CodeLanguage, Parser>();
const loading = new Map<CodeLanguage, Promise<Parser | null>>();

/**
 * Loads the grammar a code block names. Resolves to false when there is none or it failed to load,
 * and the block stays plain.
 */
export async function loadCodeLanguage(name: string | undefined): Promise<boolean> {
  const lang = findCodeLanguage(name);
  if (!lang) return false;
  if (parsers.has(lang)) return true;
  let pending = loading.get(lang);
  if (!pending) {
    pending = lang.load().then(
      (parser) => {
        parsers.set(lang, parser);
        return parser;
      },
      () => null,
    );
    loading.set(lang, pending);
  }
  return (await pending) !== null;
}

/** The color of a highlighted range. A tag can match several rules; the last in `syntaxColors` wins, as in tokens.css. */
const colorOfClass = new Map<string, SyntaxColor>(
  syntaxColors.map((color) => [`nido-syntax-${color}`, color]),
);
function colorOf(classes: string): string | undefined {
  let best = -1;
  for (const name of classes.split(" ")) {
    const color = colorOfClass.get(name);
    if (color !== undefined) best = Math.max(best, syntaxColors.indexOf(color));
  }
  return best < 0 ? undefined : `var(--syntax-${syntaxColors[best]})`;
}

/** Tokens for the code from `from`, which starts a line, to its end. */
function colorLines(code: string, tree: Tree, from: number): CodeLines {
  const lines: CodeLines = [[]];
  let pos = from;
  const add = (to: number, color?: string) => {
    while (pos < to) {
      const newline = code.indexOf("\n", pos);
      const end = newline === -1 || newline >= to ? to : newline;
      if (end > pos) {
        const content = code.slice(pos, end);
        const line = lines.at(-1) as CodeToken[];
        const last = line.at(-1);
        // Neighbors of one color make one span: fewer elements to draw.
        if (last && last.color === color) last.content += content;
        else line.push(color ? { content, color } : { content });
      }
      if (end < to) {
        lines.push([]);
        pos = end + 1;
      } else {
        pos = end;
      }
    }
  };
  highlightTree(
    tree,
    syntaxHighlighter,
    (start, end, classes) => {
      add(start);
      add(end, colorOf(classes));
    },
    from,
    code.length,
  );
  add(code.length);
  return lines;
}

// `whole` marks a result colored from scratch, not built on an earlier one.
type Colored = { lang: CodeLanguage; code: string; tree: Tree; lines: CodeLines; whole: boolean };

// The last few blocks colored, so a block that grows colors only its new tail again. A few entries,
// so blocks above it that draw again don't push out the one streaming.
const recent: Colored[] = [];
const RECENT_LIMIT = 8;

/** Where `code` starts its `line`th line. */
function lineStart(code: string, line: number): number {
  let pos = 0;
  for (let i = 0; i < line; i++) pos = code.indexOf("\n", pos) + 1;
  return pos;
}

/**
 * The first line to color again: the old last line, which new text may continue. Markdown goes back
 * to the last blank line, because a later line can turn the text above it into a heading.
 */
function restartLine(lang: CodeLanguage, lines: CodeLines): number {
  let line = lines.length - 1;
  if (lang.name === "Markdown") {
    while (line > 0 && !(lines[line - 1] as CodeToken[]).every((t) => !t.content.trim())) line--;
  }
  return Math.max(0, line);
}

/**
 * Returns null when the language is unknown or its grammar isn't loaded yet (`loadCodeLanguage`
 * loads it). While `streaming`, code that only adds to code colored a moment ago reuses the old
 * tree and colors only its new tail. A finished block is colored from scratch, once, because a
 * reused tree can parse differently and a later line can change how earlier ones read.
 */
export function highlightCodeLines(
  code: string,
  name: string | undefined,
  { streaming = false }: { streaming?: boolean } = {},
): CodeLines | null {
  const lang = findCodeLanguage(name);
  const parser = lang && parsers.get(lang);
  if (!lang || !parser) return null;
  let before: Colored | undefined;
  for (const entry of recent) {
    if (entry.lang !== lang || !code.startsWith(entry.code)) continue;
    if (!before || entry.code.length > before.code.length) before = entry;
  }
  if (before?.code === code && (streaming || before.whole)) return before.lines;
  if (!streaming && before) {
    recent.splice(recent.indexOf(before), 1);
    before = undefined;
  }
  let tree: Tree;
  let lines: CodeLines;
  if (before) {
    const at = before.code.length;
    const fragments = TreeFragment.applyChanges(TreeFragment.addTree(before.tree), [
      { fromA: at, toA: at, fromB: at, toB: code.length },
    ]);
    tree = parser.parse(code, fragments);
    const restart = restartLine(lang, before.lines);
    lines = before.lines.slice(0, restart).concat(colorLines(code, tree, lineStart(code, restart)));
    recent.splice(recent.indexOf(before), 1);
  } else {
    tree = parser.parse(code);
    lines = colorLines(code, tree, 0);
  }
  recent.push({ lang, code, tree, lines, whole: !before });
  if (recent.length > RECENT_LIMIT) recent.shift();
  return lines;
}
