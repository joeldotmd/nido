import {
  defineLanguageFacet,
  Language,
  StreamLanguage,
  type StreamParser,
} from "@codemirror/language";
import { RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, ViewPlugin, type DecorationSet, type EditorView } from "@codemirror/view";
import {
  codeLines,
  findCodeLanguage,
  isShikiLanguage,
  StreamModeParser,
  type CodeLines,
} from "@nido/ui/syntax";
import { colorRuns } from "./code-colors";

/**
 * Shiki colors the whole file at once, including text outside the view.
 * Leave longer files plain when only Shiki supports the language.
 */
const MAX_SHIKI_LENGTH = 100_000;

/** Use Shiki when no incremental parser is available. */
function shikiColors(language: string): Extension {
  return ViewPlugin.fromClass(
    class {
      colors: DecorationSet = Decoration.none;
      private gone = false;

      constructor(view: EditorView) {
        this.color(view);
      }

      update({ docChanged, view }: { docChanged: boolean; view: EditorView }) {
        if (docChanged) this.color(view);
      }

      destroy() {
        this.gone = true;
      }

      private color(view: EditorView) {
        const { doc } = view.state;
        this.colors = Decoration.none;
        if (doc.length > MAX_SHIKI_LENGTH) return;
        const code = doc.toString();
        const show = (lines: CodeLines) => {
          const colors = new RangeSetBuilder<Decoration>();
          for (const { from, to, className } of colorRuns(lines, code)) {
            colors.add(from, to, Decoration.mark({ class: className }));
          }
          this.colors = colors.finish();
        };
        show(
          codeLines(code, language, {}, (lines) => {
            if (this.gone || view.state.doc !== doc) return;
            show(lines);
            view.dispatch({});
          }),
        );
      }
    },
    { decorations: (plugin) => plugin.colors },
  );
}

/**
 * Accept the same names, aliases, and extensions as code blocks. Parse visible text as needed,
 * fall back to Shiki, and leave unknown languages plain.
 */
export async function loadSourceLanguage(language: string): Promise<Extension> {
  const known = findCodeLanguage(language);
  if (!known) return isShikiLanguage(language) ? shikiColors(language) : [];
  const parser = await known.load();
  // Use CodeMirror for incremental parsing. `StreamModeParser` reads the whole file at once.
  return parser instanceof StreamModeParser
    ? StreamLanguage.define(parser.mode as StreamParser<unknown>)
    : new Language(defineLanguageFacet(), parser, [], known.name);
}
