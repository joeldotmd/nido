import {
  codeLanguages,
  codeLines,
  findCodeLanguage,
  isShikiLanguage,
  shikiLanguageNames,
} from "@nido/ui/syntax";
import type { CodeHighlighterPlugin, HighlightResult } from "streamdown";

/**
 * The editor's `codeLines` from `@nido/ui/syntax` colors each block, which stays plain until the
 * colors are ready. While `streaming`, only the growing tail needs new colors. When the reply
 * ends, switching plugins makes streamdown request every block again. Coloring each block from
 * scratch then gives the same result as a single pass over the finished code.
 *
 * The reply leaves streamdown's `isAnimating` off on purpose: passing it would disable Copy until
 * streaming ends. streamdown recognizes only the "shiki" plugin name. Its requested themes are
 * ignored because `--syntax-*` variables already follow light and dark mode.
 */
function colorPlugin(streaming: boolean): CodeHighlighterPlugin {
  const options = { streaming };
  return {
    name: "shiki",
    type: "code-highlighter",
    getSupportedLanguages: () => [
      ...codeLanguages.flatMap((lang) => [lang.name.toLowerCase(), ...lang.aliases]),
      ...shikiLanguageNames.flatMap((line) => line.split(" ")),
    ],
    getThemes: () => ["nido", "nido"],
    supportsLanguage: (language) =>
      findCodeLanguage(language) !== null || isShikiLanguage(language),
    // streamdown keeps showing its last result when this returns null, so a block that grows
    // while its grammar loads would stop growing: `codeLines` gives the plain lines instead.
    highlight: ({ code, language }, callback): HighlightResult => ({
      tokens: codeLines(code, language, options, callback && ((tokens) => callback({ tokens }))),
    }),
  };
}

export const codeColors = colorPlugin(false);
export const streamingCodeColors = colorPlugin(true);
