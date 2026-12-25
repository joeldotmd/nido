import { NodeSelection, type EditorState } from "@tiptap/pm/state";
import type { MarkType } from "@tiptap/pm/model";
import { allowed } from "./page-link-popup";

/** The selection toolbar's styles, by the marks they put on, then its link. */
const MARKS = {
  bold: "bold",
  italic: "italic",
  underline: "underline",
  strike: "strike",
  code: "code",
  link: "nidoLink",
};

export type ToolbarMark = keyof typeof MARKS;

/** Which of the toolbar's buttons are on: those whose mark all of the selected text has. */
export type SelectionToolbarState = { on: Record<ToolbarMark, boolean> };

/** Whether all the text from `from` to `to` has `type`, and there's some. */
function allHave(state: EditorState, from: number, to: number, type: MarkType | undefined) {
  if (type === undefined) return false;
  let text = false;
  let all = true;
  state.doc.nodesBetween(from, to, (node) => {
    if (!node.isText) return true;
    text = true;
    if (!type.isInSet(node.marks)) all = false;
    return false;
  });
  return text && all;
}

/**
 * Null where the toolbar doesn't show: nothing selected, a block selected whole, or no style can go
 * there, as in code or a part of the Page that can't be typed in. Whether the Page can be typed in
 * at all is the editor's to say.
 */
export function selectionToolbarAt(state: EditorState): SelectionToolbarState | null {
  const { selection, schema } = state;
  if (selection.empty || selection instanceof NodeSelection) return null;
  const { from, to } = selection;
  const bold = schema.marks.bold;
  if (bold === undefined) return null;
  // A style can go where switching Bold changes the text, and the Page's rules let it.
  const trial = state.tr.removeMark(from, to, bold);
  if (!trial.docChanged) trial.addMark(from, to, bold.create());
  if (!trial.docChanged || !allowed(state, trial)) return null;
  const has = (name: string) => allHave(state, from, to, schema.marks[name]);
  const on = {
    bold: has(MARKS.bold),
    italic: has(MARKS.italic),
    underline: has(MARKS.underline),
    strike: has(MARKS.strike),
    code: has(MARKS.code),
    link: has(MARKS.link),
  };
  return { on };
}
