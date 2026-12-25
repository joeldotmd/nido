import editorWorker from "monaco-editor/editor/editor.worker?worker";
import { editor as monacoEditor } from "monaco-editor/editor/editor.api";
import type { editor as MonacoEditor } from "monaco-editor";
import { useEffect, useEffectEvent, useRef } from "react";
import { syncMonacoTheme } from "@/appearance/monaco-theme";
import { cn } from "@/lib/utils";
import type { TabPlace } from "./tab-places";
import "./source-viewer-languages";
import {
  SOURCE_FONT_SIZE,
  SOURCE_LINE_HEIGHT,
  SOURCE_LINE_NUMBER_CHARS,
  SOURCE_PADDING_BOTTOM,
  SOURCE_PADDING_TOP,
  sourceBoxClass,
} from "./source-viewer-metrics";

declare global {
  interface Window {
    MonacoEnvironment?: {
      getWorker(workerId: string, label: string): Worker;
    };
  }
}

window.MonacoEnvironment = {
  getWorker() {
    // Source is read-only and uses syntax tokenizers only. Keep language-service
    // workers out of the bundle until editing or diagnostics require them.
    return new editorWorker();
  },
};

/**
 * `source`, read-only in Monaco, with `language`'s colors. `place` keeps where the reader leaves it
 * (the cursor, the selection and the scroll), and the viewer opens there again.
 */
export function SourceViewer({
  source,
  language = "markdown",
  place = null,
}: {
  source: string;
  language?: string;
  place?: TabPlace<MonacoEditor.ICodeEditorViewState> | null;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const keptView = useEffectEvent(() => place?.kept() ?? null);
  const keepView = useEffectEvent((view: MonacoEditor.ICodeEditorViewState | null) => {
    if (view) place?.keep(view);
  });

  useEffect(() => {
    if (!hostRef.current) return;

    const editor = monacoEditor.create(hostRef.current, {
      value: source,
      language,
      readOnly: true,
      domReadOnly: true,
      automaticLayout: true,
      minimap: { enabled: false },
      lineNumbers: "on",
      lineNumbersMinChars: SOURCE_LINE_NUMBER_CHARS,
      glyphMargin: false,
      folding: false,
      renderLineHighlight: "none",
      overviewRulerLanes: 0,
      hideCursorInOverviewRuler: true,
      scrollBeyondLastLine: false,
      wordWrap: "on",
      fontFamily:
        getComputedStyle(document.documentElement)
          .getPropertyValue("--font-editor-family")
          .trim() || '"IBM Plex Mono", ui-monospace, monospace',
      fontSize: SOURCE_FONT_SIZE,
      fontWeight: "400",
      fontLigatures: false,
      letterSpacing: 0,
      lineHeight: SOURCE_LINE_HEIGHT,
      padding: { top: SOURCE_PADDING_TOP, bottom: SOURCE_PADDING_BOTTOM },
      scrollbar: {
        verticalScrollbarSize: 10,
        horizontalScrollbarSize: 10,
      },
      stickyScroll: { enabled: false },
      contextmenu: true,
      links: true,
    });

    const root = document.documentElement;
    const syncAppearance = () => {
      syncMonacoTheme(root);
      editor.updateOptions({
        fontFamily:
          getComputedStyle(root).getPropertyValue("--font-editor-family").trim() ||
          '"IBM Plex Mono", ui-monospace, monospace',
      });
    };
    syncAppearance();
    const appearanceObserver = new MutationObserver(syncAppearance);
    appearanceObserver.observe(root, { attributes: true, attributeFilter: ["class", "style"] });

    const kept = keptView();
    if (kept) editor.restoreViewState(kept);
    const keep = () => keepView(editor.saveViewState());
    const cursorChanges = editor.onDidChangeCursorSelection(keep);
    const scrollChanges = editor.onDidScrollChange(keep);

    editorRef.current = editor;
    return () => {
      cursorChanges.dispose();
      scrollChanges.dispose();
      appearanceObserver.disconnect();
      editor.dispose();
      editorRef.current = null;
    };
  }, [language]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || editor.getValue() === source) return;
    editor.setValue(source);
  }, [source]);

  return (
    <div
      ref={hostRef}
      className={cn("nido-source-viewer overflow-hidden", sourceBoxClass)}
      aria-label="Source viewer"
    />
  );
}
