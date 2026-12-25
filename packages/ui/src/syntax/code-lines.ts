import { findCodeLanguage } from "./languages";
import { highlightCodeLines, loadCodeLanguage, type CodeLines } from "./highlight";
import { isShikiLanguage } from "./shiki-fallback";
import { shikiCodeLines } from "./shiki-lines";

/** Each line of `code` as one uncolored token. */
export const plainCodeLines = (code: string): CodeLines =>
  code.split("\n").map((line) => [{ content: line }]);

/**
 * Colors a code block the way the editor does, where there's no editor. Returns the colors at once
 * when it can, else the plain lines, and `done` gets the colors once they're ready, so only colors
 * change and no line moves. A language CodeMirror has uses its grammar, one only Shiki has loads
 * Shiki, and any other stays plain. With `streaming`, only the new tail is colored again; a
 * finished block is colored from scratch.
 */
export function codeLines(
  code: string,
  language: string,
  { streaming = false }: { streaming?: boolean } = {},
  done?: (lines: CodeLines) => void,
): CodeLines {
  const options = { streaming };
  const lines = highlightCodeLines(code, language, options);
  if (lines) return lines;
  if (!findCodeLanguage(language) && isShikiLanguage(language)) {
    return (
      shikiCodeLines(code, language, streaming, (colored) => done?.(colored)) ??
      plainCodeLines(code)
    );
  }
  if (findCodeLanguage(language) && done) {
    void loadCodeLanguage(language).then((loaded) => {
      const colored = loaded ? highlightCodeLines(code, language, options) : null;
      if (colored) done(colored);
    });
  }
  return plainCodeLines(code);
}
