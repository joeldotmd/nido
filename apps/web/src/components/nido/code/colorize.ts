import { editor, languages } from "monaco-editor/editor/editor.api";
import { syncMonacoTheme } from "@/appearance/monaco-theme";
import "../source-viewer-languages";

/** The Monaco language a code fence names by ID, alias or file extension (`ts`, `bash`), if any. */
function monacoLanguage(name: string): string | null {
  const lower = name.toLowerCase();
  const match = languages
    .getLanguages()
    .find(
      ({ id, aliases, extensions }) =>
        id === lower ||
        aliases?.some((alias) => alias.toLowerCase() === lower) ||
        extensions?.includes(`.${lower}`),
    );
  return match?.id ?? null;
}

/**
 * `code` as HTML colorized for `language`, or null when Monaco doesn't know the language. Monaco
 * escapes the text, ends every line with `<br/>` and writes spaces as no-break spaces; this turns
 * them back into the newlines and spaces the `<pre>` keeps, so copied code reads as written, except
 * that tabs come out as spaces.
 */
export async function colorize(code: string, language: string): Promise<string | null> {
  const id = monacoLanguage(language);
  if (id === null) return null;
  // Monaco's classes stand for colors in the theme set when it colorizes, so set the app's first.
  syncMonacoTheme(document.documentElement);
  const html = await editor.colorize(code, id, { tabSize: 2 });
  return html
    .replace(/<br\/>$/, "")
    .replaceAll("<br/>", "\n")
    .replaceAll("\u00a0", " ");
}
