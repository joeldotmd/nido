import type { CodeLines, CodeToken } from "./highlight";
import { shikiSyntaxTheme } from "./shiki-fallback";
import type {
  CodeHighlighterPlugin as ShikiPlugin,
  HighlightResult as ShikiResult,
} from "@streamdown/code";

type Theme = ShikiPlugin extends { getThemes: () => [infer T, unknown] } ? T : never;

const themes: [Theme, Theme] = [shikiSyntaxTheme, shikiSyntaxTheme];

let plugin: ShikiPlugin | null = null;
let shikiNames: ReturnType<ShikiPlugin["getSupportedLanguages"]> = [];
let loading: Promise<ShikiPlugin | null> | null = null;

/** Whether Shiki has been asked for: only a block in a language CodeMirror lacks asks for it. */
export function shikiRequested(): boolean {
  return loading !== null;
}

/** Loads Shiki, through `@streamdown/code`, the first time a block needs it. */
function loadShiki(): Promise<ShikiPlugin | null> {
  loading ??= import("@streamdown/code").then(
    ({ createCodePlugin }) => {
      plugin = createCodePlugin({ themes });
      shikiNames = plugin.getSupportedLanguages();
      return plugin;
    },
    () => null,
  );
  return loading;
}

const fallbackColor = shikiSyntaxTheme.fg;
const converted = new WeakMap<ShikiResult, CodeLines>();

/**
 * Shiki's tokens as the editor's: the default color is left out and neighbors of one color make one
 * span, as `highlightCodeLines` gives them.
 */
function toLines(result: ShikiResult): CodeLines {
  let lines = converted.get(result);
  if (lines) return lines;
  lines = result.tokens.map((row) => {
    const line: CodeToken[] = [];
    for (const token of row) {
      const raw = token.color ?? token.htmlStyle?.color;
      const color = raw && raw !== fallbackColor ? raw : undefined;
      const last = line.at(-1);
      if (last && last.color === color) last.content += token.content;
      else line.push(color ? { content: token.content, color } : { content: token.content });
    }
    return line;
  });
  converted.set(result, lines);
  return lines;
}

/**
 * Colors code in a language only Shiki has. Returns null until Shiki and the language's grammar
 * have loaded; `done` then gets the colors. While `streaming`, Shiki colors only the lines after
 * the ones it colored before; a finished block's colors are kept.
 */
export function shikiCodeLines(
  code: string,
  language: string,
  streaming: boolean,
  done: (lines: CodeLines) => void,
): CodeLines | null {
  const ask = (shiki: ShikiPlugin) => {
    // Shiki's own name for the language: each of its IDs and aliases, lowercase.
    const name = shikiNames.find((known) => known === language.trim().toLowerCase());
    if (!name) return null;
    return shiki.highlight({ code, language: name, themes, isIncomplete: streaming }, (result) =>
      done(toLines(result)),
    );
  };
  if (plugin) {
    const result = ask(plugin);
    return result ? toLines(result) : null;
  }
  void loadShiki().then((shiki) => {
    if (!shiki) return;
    const result = ask(shiki);
    if (result) done(toLines(result));
  });
  return null;
}
