import { editor as monacoEditor } from "monaco-editor/editor/editor.api";
import { BUNDLED_THEME_IDS } from "@nido/core/setting-choices";
import { bundledThemes, type NidoThemeId } from "@nido/ui";

for (const id of BUNDLED_THEME_IDS) {
  const theme = bundledThemes[id];
  monacoEditor.defineTheme(id, {
    base: theme.mode === "dark" ? "vs-dark" : "vs",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": theme.editor.canvas,
      "editor.foreground": theme.editor.foreground,
      "editorLineNumber.foreground": theme.editor.lineNumber,
      "editor.selectionBackground": theme.editor.selection,
      "editorGutter.background": theme.editor.canvas,
      "editorWidget.border": theme.editor.border,
    },
  });
}

export function syncMonacoTheme(root: HTMLElement) {
  const theme: NidoThemeId = root.classList.contains("dark") ? "nido-dark" : "nido-light";
  monacoEditor.setTheme(theme);
}
