import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { readMarkdownBlocks } from "@nido/core/markdown-reader";
import { closeHistory, undo } from "@tiptap/pm/history";
import { Plugin, PluginKey, TextSelection, Transaction, type EditorState } from "@tiptap/pm/state";
import {
  Extension,
  InputRule,
  inputRulesPlugin,
  markInputRule,
  nodeInputRule,
  textblockTypeInputRule,
  wrappingInputRule,
  type Editor,
} from "@tiptap/react";
import { CALLOUT_KINDS } from "./callout-kinds";
import { keepAsMarkdown } from "./inline-markdown";
import { readLinkBox } from "./link-box-rules";
import { FROM_CORE } from "./page-typing";
import { LIST_TYPES } from "./page-schema";
import { isListItem, stringAttribute } from "./tiptap-to-page-blocks";

/**
 * Markdown typed in a Page becomes what it writes. At the start of a block: `# ` to
 * `###### ` a heading, `- ` (or `* `, `+ `) a bullet list, `1. ` a numbered list from that number
 * (up to nine digits, as Markdown counts), `[] ` (or `[ ] `, `[x] `, `[X] `) a to-do, `> ` a
 * quote, then `[!note] ` (or another callout kind, in any case) in its empty line a callout of that
 * kind, not inside a callout, `---` (or `*** `, `___ `) a divider, and three backticks, with a language if one follows,
 * a code block, on a space or on Enter. While typing: `**bold**` or `__bold__`, `*italic*` or
 * `_italic_`, `~~strike~~` and backticks for code, the signs touching the words inside them. These
 * are the editor kit's patterns, a little stricter, run by its rules engine; the kit's own rules
 * stay off. A block made of a paragraph keeps its key and ID (`keepKey`), and a list joins a list
 * beside it at once where the file reads them as one. A code block keeps what code can't hold,
 * such as a link, a wiki link, a picture or bold, as its Markdown text (`keepAsMarkdown`).
 *
 * Only at a cursor: typed over a selection, the letters are only letters. Not in code, as the kit
 * leaves code alone. In a block that can't be typed in yet, a rule changes nothing, as no letter
 * does there.
 *
 * A web address typed and then a space or Enter becomes a link: one starting with
 * `https://`, `http://` or "www.", as far as the file reads it as a link (`addressesIn`), so a full
 * stop, a comma or a closing bracket right after it stays outside. Not in code.
 *
 * Backspace right after a rule puts the Markdown back as typed, and an address back as text, which
 * Core writes with a backslash so the file reads it as text too. It's undo's step, so it holds when
 * a save's answer comes in between, and the paragraph keeps the made block's key and ID. Anything
 * else typed or moved first, and Backspace is Backspace again.
 */

/** What a rule makes of the paragraph it is typed in: its block, a list around it, or text. */
type Made = "block" | "list" | "text";

/** What the last change to the Page made, when it was a rule's, so Backspace undoes it. */
const madeKey = new PluginKey<Made | null>("nidoMarkdownMade");

/** The marker Core writes a new list with, which the file joins to a list with the same one. */
const NEW_MARKER: Record<string, string> = { bulletList: "-", taskList: "-", orderedList: "." };

/**
 * `rule`, applied only where the editor's selection is a cursor. Where it makes the paragraph into
 * another block, as `makes` says, the new block keeps the paragraph's key and ID (`keepKey`), and
 * a new list gets the marker Core will write it with, so the Page joins it to a list beside it at
 * once, as the file will read them.
 */
function atCursor(editor: Editor, rule: InputRule, makes: Made = "text"): InputRule {
  return new InputRule({
    find: rule.find,
    handler: (props) => {
      const { selection } = editor.state;
      if (!(selection instanceof TextSelection) || !selection.empty) return null;
      const paragraph = props.state.doc.resolve(props.range.from).parent;
      const result = rule.handler(props);
      const { tr } = props.state;
      if (result === null || tr.steps.length === 0) return result;
      tr.setMeta(madeKey, makes);
      if (makes !== "text") keepKey(tr, props.range.from, paragraph, makes);
      return result;
    },
    // Backspace undoes it through the history instead (`madeKey`).
    undoable: false,
  });
}

/**
 * Gives the block made at `from` the key and ID of `paragraph`, the block it was made from. A list
 * keeps them where it stands alone. Its first item gets them too, for when the list joins one
 * above: a save uses a key once, for the first block that has it, so the list gets them when it
 * stays and the item when it doesn't. The item's own paragraph, its text, gives them up.
 */
function keepKey(tr: Transaction, from: number, paragraph: ProseMirrorNode, makes: Made) {
  const key = stringAttribute(paragraph, "key");
  const blockId: unknown = paragraph.attrs.blockId;
  const $made = tr.doc.resolve(tr.mapping.map(from));
  const set = (depth: number, value: unknown, id: unknown) => {
    const pos = $made.before(depth);
    tr.setNodeAttribute(pos, "key", value).setNodeAttribute(pos, "blockId", id);
  };
  if (makes === "block") {
    if (key !== null && $made.parent.attrs.key == null) set($made.depth, key, blockId);
    return;
  }
  const list = $made.depth < 3 ? null : $made.node($made.depth - 2);
  if (list === null || !LIST_TYPES.includes(list.type.name)) return;
  if (stringAttribute(list, "marker") === null) {
    tr.setNodeAttribute($made.before($made.depth - 2), "marker", NEW_MARKER[list.type.name]);
  }
  if (key === null) return;
  set($made.depth, null, null);
  set($made.depth - 1, key, blockId);
  if ($made.index($made.depth - 2) === 0) set($made.depth - 2, key, blockId);
}

/**
 * The key and ID of the block a rule made at the cursor, as they are now: a save's answer may
 * have counted them again. The paragraph undo brings back takes them, so it's still the block the
 * file has, with its ID, and not the paragraph as it was before that save.
 */
function madeBlock(state: EditorState, made: Made): { key: string; blockId: unknown } | null {
  const { $head } = state.selection;
  let block: ProseMirrorNode | null = null;
  if (made === "block") block = $head.parent;
  else if (made === "list" && $head.depth >= 3 && isListItem($head.node($head.depth - 1))) {
    block =
      $head.index($head.depth - 2) === 0
        ? $head.node($head.depth - 2)
        : $head.node($head.depth - 1);
  }
  const key = block === null ? null : stringAttribute(block, "key");
  return block === null || key === null ? null : { key, blockId: block.attrs.blockId };
}

/** The marks a typed address may have and still become a link: not code, a link or Markdown. */
const ADDRESS_MARKS = new Set(["bold", "italic", "strike", "underline"]);

/** Where a web address is in a word, and the address it links to. */
type Address = { from: number; to: number; href: string };

/**
 * The web addresses in `word` as Core reads the file it's written in: where each is in the word
 * and its address. Only one written bare, as typed, starting with `https://`, `http://` or "www."
 * (read with `http://` in front, as the file reads it), and only one the Link box takes too
 * (`readLinkBox`). `example.com`, Markdown for a link and an address in angle brackets aren't.
 */
function addressesIn(word: string): Address[] {
  const [read] = readMarkdownBlocks(word);
  if (read?.type !== "paragraph") return [];
  return (read.inline ?? []).flatMap((node): Address[] => {
    if (node.type !== "link") return [];
    const shown = word.slice(node.range.start, node.range.end);
    const [only, ...rest] = node.children;
    const typed = rest.length === 0 && only?.type === "text" && only.value === shown;
    const web = /^https?:\/\//u.test(node.href) && readLinkBox(shown).kind === "link";
    return typed && web ? [{ from: node.range.start, to: node.range.end, href: node.href }] : [];
  });
}

/**
 * Makes the web addresses in the word that ends at `end` in `tr`'s Page into links. Nothing when
 * the word holds more than text (`ADDRESS_MARKS`), such as a wiki link. True when it did.
 */
function linkWordBefore(tr: Transaction, end: number): boolean {
  const $end = tr.doc.resolve(end);
  if ($end.parent.type.spec.code) return false;
  // A line break ends a word, as a space does; anything else that isn't text is in it.
  const leaf = (node: ProseMirrorNode) => (node.type.name === "hardBreak" ? "\n" : "\ufffc");
  const before = $end.parent.textBetween(0, $end.parentOffset, undefined, leaf);
  const word = /\S+$/u.exec(before)?.[0];
  if (word === undefined) return false;
  const start = end - word.length;
  let plain = true;
  tr.doc.nodesBetween(start, end, (node) => {
    const marked = node.marks.some((mark) => !ADDRESS_MARKS.has(mark.type.name));
    if (node.isInline && (!node.isText || marked)) plain = false;
  });
  const link = tr.doc.type.schema.marks.nidoLink;
  if (!plain || link === undefined) return false;
  const addresses = addressesIn(word);
  for (const { from, to, href } of addresses) {
    tr.addMark(start + from, start + to, link.create({ kind: "external", href }));
  }
  return addresses.length > 0;
}

/** A space, as the key or as typed text, but not Enter: "#" and Enter is a line with "#". */
const SPACE = "[^\\S\\n]";

/** The rules, for the blocks and marks `editor`'s Page has. */
function markdownRules(editor: Editor): InputRule[] {
  const { nodes, marks } = editor.schema;
  const rules: InputRule[] = [];
  const add = (rule: InputRule, makes: Made = "text") => rules.push(atCursor(editor, rule, makes));
  const { heading, bulletList, orderedList, taskItem, blockquote, horizontalRule, nidoCode } =
    nodes;
  if (heading) {
    add(
      textblockTypeInputRule({
        find: new RegExp(`^(#{1,6})${SPACE}$`),
        type: heading,
        getAttributes: (match) => ({ level: match[1]!.length }),
      }),
      "block",
    );
  }
  if (bulletList) {
    add(
      wrappingInputRule({
        find: new RegExp(`^\\s*([-+*])${SPACE}$`),
        type: bulletList,
        // Into the list above only where the file reads one list (`NEW_MARKER`).
        joinPredicate: (_match, list: ProseMirrorNode) =>
          stringAttribute(list, "marker") === NEW_MARKER.bulletList,
      }),
      "list",
    );
  }
  if (orderedList) {
    add(
      wrappingInputRule({
        find: new RegExp(`^(\\d{1,9})\\.${SPACE}$`),
        type: orderedList,
        getAttributes: (match) => ({ start: Number(match[1]) }),
        // Into the list above only where the file reads one list, whatever the number: its
        // items are numbered on from the first.
        joinPredicate: (_match, list: ProseMirrorNode) =>
          stringAttribute(list, "marker") === NEW_MARKER.orderedList,
      }),
      "list",
    );
  }
  if (taskItem) {
    add(
      wrappingInputRule({
        find: new RegExp(`^\\s*(\\[([ xX])?\\])${SPACE}$`),
        type: taskItem,
        getAttributes: (match) => ({ checked: match[2] === "x" || match[2] === "X" }),
      }),
      "list",
    );
  }
  if (blockquote) {
    add(wrappingInputRule({ find: new RegExp(`^\\s*>${SPACE}$`), type: blockquote }));
  }
  const { callout, calloutTitle } = editor.schema.nodes;
  if (blockquote && callout && calloutTitle) {
    // "[!note] " typed in the only line of a quote with nothing else in it, as "> [!note] " typed
    // in an empty block makes: a callout of that kind in the quote's place, its key and ID kept,
    // with an empty title and the cursor in its body. Not inside a callout.
    const kinds = CALLOUT_KINDS.map(({ kind }) => kind).join("|");
    const find = new RegExp(`^\\[!(${kinds})\\]${SPACE}$`, "i");
    add(
      new InputRule({
        find,
        handler: ({ state, range, match }) => {
          const $from = state.doc.resolve(range.from);
          const line = $from.parent;
          const quote = $from.node(-1);
          const alone =
            quote.type === blockquote &&
            quote.childCount === 1 &&
            $from.parentOffset === 0 &&
            line.content.size === state.doc.resolve(range.to).parentOffset;
          const inCallout = Array.from({ length: $from.depth }, (_, depth) =>
            $from.node(depth),
          ).some((node) => node.type === callout);
          const kind = match[1]?.toLowerCase();
          if (!alone || inCallout || kind === undefined) return null;
          const at = $from.before(-1);
          const { key, blockId } = quote.attrs;
          const made = callout.create({ kind, key, blockId }, [
            calloutTitle.create(),
            line.type.create(line.attrs),
          ]);
          const { tr } = state;
          tr.replaceWith(at, at + quote.nodeSize, made);
          // Inside the callout, past its empty title, into its body's line.
          tr.setSelection(TextSelection.create(tr.doc, at + 4));
        },
      }),
    );
  }
  if (horizontalRule) {
    const divider = nodeInputRule({ find: /^(?:---|—-|___\s|\*\*\*\s)$/, type: horizontalRule });
    add(
      new InputRule({
        find: divider.find,
        // Only where a divider can take the paragraph's place: not in a table's cell, and not in a
        // callout's title, which is one line (the callout would let a divider stand where its
        // optional title is, and split in two).
        handler: (props) => {
          const $start = props.state.doc.resolve(props.range.from);
          const parent = $start.node(-1);
          if (
            $start.parent.type.name === "calloutTitle" ||
            !parent.canReplaceWith($start.index(-1), $start.indexAfter(-1), horizontalRule)
          ) {
            return null;
          }
          return divider.handler(props);
        },
      }),
    );
  }
  if (nidoCode) {
    // Also on Enter, which the rules engine reads as a line break typed.
    const code = textblockTypeInputRule({
      find: /^```([^\s`]*)\s$/,
      type: nidoCode,
      getAttributes: (match) => ({ language: match[1] ? match[1] : null }),
    });
    add(
      new InputRule({
        find: code.find,
        // Code holds only text: the rest of the line, a link or a picture, stays as its Markdown.
        handler: (props) => {
          const $start = props.state.doc.resolve(props.range.from);
          if (!$start.node(-1).canReplaceWith($start.index(-1), $start.indexAfter(-1), nidoCode)) {
            return null;
          }
          keepAsMarkdown(props.state.tr, props.range.to, $start.end());
          return code.handler(props);
        },
      }),
      "block",
    );
  }
  const mark = (name: string, find: RegExp) => {
    const type = marks[name];
    if (type) add(markInputRule({ find, type }));
  };
  // The signs touch the words inside them, as Markdown reads them: `2 * 3 * 4` stays text.
  mark("bold", /(?:^|\s)(\*\*(?!\s)([^*]+)(?<!\s)\*\*)$/);
  mark("bold", /(?:^|\s)(__(?!\s)([^_]+)(?<!\s)__)$/);
  mark("italic", /(?:^|\s)(\*(?!\s)([^*]+)(?<!\s)\*)$/);
  mark("italic", /(?:^|\s)(_(?!\s)([^_]+)(?<!\s)_)$/);
  mark("strike", /(?:^|\s)(~~(?!\s)([^~]+)(?<!\s)~~)$/);
  mark("code", /(^|[^`])`([^`]+)`(?!`)$/);
  // The typed space is in the Page by now, at the range's end.
  add(
    new InputRule({
      find: new RegExp(`\\S${SPACE}$`),
      handler: ({ state, range }) => (linkWordBefore(state.tr, range.to - 1) ? undefined : null),
    }),
  );
  return rules;
}

/** What `transaction` made, when it's a rule's change. */
function madeBy(transaction: Transaction): Made | null {
  if (transaction.getMeta("inputRule") !== true) return null;
  const made: unknown = transaction.getMeta(madeKey);
  return made === "block" || made === "list" ? made : "text";
}

export const MarkdownTyping = Extension.create({
  name: "nidoMarkdownTyping",
  // Before `PageTyping` (1000): its keys and its handling of typed letters.
  priority: 1001,

  addKeyboardShortcuts() {
    return {
      // An address before the cursor becomes a link, and Enter goes on as it would.
      Enter: ({ editor }) => {
        const { state, dispatch } = editor.view;
        const { selection } = state;
        if (!(selection instanceof TextSelection) || !selection.empty) return false;
        const tr = state.tr;
        if (linkWordBefore(tr, selection.from)) dispatch(closeHistory(tr));
        return false;
      },
      Backspace: ({ editor }) => {
        const { state, dispatch } = editor.view;
        const made = madeKey.getState(state);
        if (made == null) return false;
        const block = madeBlock(state, made);
        return undo(state, (tr) => {
          const { $head } = tr.selection;
          if (block !== null && $head.parent.isTextblock) {
            const position = $head.before();
            tr.setNodeAttribute(position, "key", block.key);
            tr.setNodeAttribute(position, "blockId", block.blockId);
          }
          dispatch(tr);
        });
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      inputRulesPlugin({ editor: this.editor, rules: markdownRules(this.editor) }),
      new Plugin<Made | null>({
        key: madeKey,
        state: {
          init: () => null,
          apply(transaction, wasMade) {
            const made = madeBy(transaction);
            if (made !== null) return made;
            // What the Page does in the same step, such as joining two lists, and Core's own
            // changes, such as a save's answer, leave the rule last.
            const root: unknown = transaction.getMeta("appendedTransaction");
            if (root instanceof Transaction && madeBy(root) !== null) return wasMade;
            if (transaction.getMeta(FROM_CORE) === true) return wasMade;
            return transaction.docChanged || transaction.selectionSet ? null : wasMade;
          },
        },
      }),
    ];
  },
});
