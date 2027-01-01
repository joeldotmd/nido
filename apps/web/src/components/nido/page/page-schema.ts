// The Page's Tiptap extensions, apart from PageEditor so tests can build them as they are.
// PageEditor swaps in the code node view from `code-view.ts`.
import Code from "@tiptap/extension-code";
import Paragraph from "@tiptap/extension-paragraph";
import { TableCell, TableHeader, TableKit } from "@tiptap/extension-table";
import TaskItem from "@tiptap/extension-task-item";
import { DOMSerializer, type DOMOutputSpec, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type NodeView } from "@tiptap/pm/view";
import {
  Extension,
  Mark,
  mergeAttributes,
  Node,
  type AnyExtension,
  type Editor,
  type NodeViewRendererProps,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { blockLabel } from "./callout-kinds";

/** A screen whose main pointer is a finger, where the focus in the Page opens the keyboard. */
const TOUCH = "(pointer: coarse)";

/** A to-do's box, as screen readers name it, from its own text (not its nested items'). */
const toDoLabel = (words: string) => (words.trim() === "" ? "To-do" : `To-do: ${words}`);

/** The editor kit's to-do, for its box: the list item below draws it. */
const KitToDo = TaskItem.configure({
  nested: true,
  // How the styles and `parseHTML` below tell a to-do from an item without a box.
  HTMLAttributes: { "data-type": "taskItem" },
  a11y: { checkboxLabel: (node) => toDoLabel(node.firstChild?.textContent ?? "") },
});

/** Whether a list item is a to-do: an item with a box, ticked or not. */
const hasBox = (item: ProseMirrorNode) => item.attrs.checked !== null;

/**
 * The editor kit's list item, with a box or without one, as Core has it: `checked` is true or
 * false on a to-do, and null on an item with no box. So one list holds both.
 */
const withBoxes = (kitItem: Node) =>
  kitItem.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        checked: {
          default: null,
          keepOnSplit: false,
          parseHTML: (element: HTMLElement) =>
            element.getAttribute("data-type") === "taskItem"
              ? element.getAttribute("data-checked") === "true"
              : null,
          renderHTML: ({ checked }: Record<string, unknown>) =>
            typeof checked === "boolean" ? { "data-checked": String(checked) } : {},
        },
      };
    },

    parseHTML() {
      return [
        {
          tag: 'li[data-type="taskItem"]',
          priority: 51,
          contentElement: (element: HTMLElement) => element.querySelector("div") ?? element,
        },
        { tag: "li" },
      ];
    },

    renderHTML({ node, HTMLAttributes }): DOMOutputSpec {
      if (!hasBox(node)) return ["li", HTMLAttributes, 0];
      const checked = node.attrs.checked === true ? "checked" : null;
      return [
        "li",
        mergeAttributes(HTMLAttributes, { "data-type": "taskItem" }),
        ["label", ["input", { type: "checkbox", checked }], ["span"]],
        ["div", 0],
      ];
    },

    addKeyboardShortcuts() {
      return { ...this.parent?.(), Enter: ({ editor }) => splitItem(editor) };
    },

    addNodeView() {
      const kitView = KitToDo.config.addNodeView?.call({
        ...this,
        options: KitToDo.options,
        parent: null,
      });
      return (props) => {
        const { node } = props;
        if (!kitView || !hasBox(node)) {
          const spec = node.type.spec.toDOM?.(node) ?? ["li", 0];
          return DOMSerializer.renderSpec(document, spec);
        }
        return boxView(props, kitView(props));
      };
    },
  });

/**
 * Enter in a list item: the new item has an empty box where the one it's split from has one. An
 * empty last item of a nested list goes out to the list around it, and there it has one where the
 * item it was in does.
 */
function splitItem(editor: Editor): boolean {
  const { $from } = editor.state.selection;
  if ($from.depth < 2) return false;
  const item = $from.node(-1);
  const leaves =
    $from.depth > 3 && $from.parent.content.size === 0 && $from.indexAfter(-1) === item.childCount;
  const like = leaves ? $from.node(-3) : item;
  const checked = like.attrs.checked == null ? null : false;
  return editor.commands.command(({ tr, commands }) => {
    if (!commands.splitListItem("listItem", { checked })) return false;
    if (leaves) tr.setNodeAttribute(tr.selection.$from.before(-1), "checked", checked);
    return true;
  });
}

/**
 * A to-do's view. On a touch screen, ticking its box leaves the focus where it was, so the keyboard
 * stays closed. Elsewhere the editor kit's tick still puts the focus in the Page.
 */
function boxView(props: NodeViewRendererProps, view: NodeView): NodeView {
  const { dom } = view;
  if (!(dom instanceof HTMLElement)) return view;
  /** The box as the Page has it: a tick the Page refused goes back. */
  const settle = (box: HTMLInputElement) => {
    const position = props.getPos();
    const item = typeof position === "number" ? props.editor.state.doc.nodeAt(position) : null;
    if (item !== null) box.checked = item.attrs.checked === true;
  };
  const ownBox = (event: Event) => {
    const box = event.target;
    return box instanceof HTMLInputElement && box.closest("li") === dom ? box : null;
  };
  // Before the kit's own listener on the box, which then doesn't run.
  const tick = (event: Event) => {
    const box = ownBox(event);
    if (box === null) return;
    if (!window.matchMedia(TOUCH).matches || !props.editor.isEditable) return;
    event.stopPropagation();
    const position = props.getPos();
    if (typeof position !== "number") return;
    const { state, dispatch } = props.editor.view;
    dispatch(state.tr.setNodeAttribute(position, "checked", box.checked));
    settle(box);
  };
  // After the kit's listener, which has ticked the item by then, or been refused.
  const ticked = (event: Event) => {
    const box = ownBox(event);
    if (box !== null) settle(box);
  };
  dom.addEventListener("change", tick, { capture: true });
  dom.addEventListener("change", ticked);
  // An item that loses its box is drawn anew, without one.
  const update: NodeView["update"] = (node, ...rest) =>
    hasBox(node) && view.update?.(node, ...rest) === true;
  return { ...view, update };
}

/** The editor kit, its list item able to have a box. */
const PageKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension) =>
      extension instanceof Node && extension.name === "listItem" ? withBoxes(extension) : extension,
    );
  },
});

/** The attribute `name`, kept in `data-<dataName>`, so a node read back from the DOM keeps it. */
function dataAttribute(name: string, dataName = name) {
  return {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute(`data-${dataName}`),
    renderHTML: (attributes: Record<string, unknown>) => {
      const value = attributes[name];
      return typeof value === "string" ? { [`data-${dataName}`]: value } : {};
    },
  };
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** An attribute kept as the element's text, which the element shows. */
function shownText() {
  return {
    default: "",
    parseHTML: (element: HTMLElement) => element.textContent,
    rendered: false,
  };
}

/**
 * Blocks that carry their exact text and the text in front of it, so they can be sent as read. A
 * table is locked, and sent that way, when Core can't save it (`isSentAsRead`).
 */
export const LOCKED_TYPES = ["table"];

/** The editor's lists, as Core has them. A to-do is an item with a box, in either. */
export const LIST_TYPES = ["bulletList", "orderedList"];

/** The nodes a Page's blocks become, which carry the block's key, ID and range. */
export const BLOCK_TYPES = [
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
  "listItem",
  "blockquote",
  "callout",
  "colonFence",
  "nidoCode",
  "table",
  "horizontalRule",
  "opaque",
];

/** A block's key, ID and source range on its node, and what Tiptap's own nodes lack. */
const BlockAttributes = Extension.create({
  name: "nidoBlockAttributes",
  addGlobalAttributes: () => [
    {
      types: BLOCK_TYPES,
      attributes: {
        key: dataAttribute("key"),
        blockId: dataAttribute("blockId", "block-id"),
        range: {
          default: null,
          parseHTML: (element) => {
            const [start, end] = (element.getAttribute("data-range") ?? "").split("-").map(Number);
            return Number.isInteger(start) && Number.isInteger(end) ? { start, end } : null;
          },
          renderHTML: (attributes) => {
            const range: unknown = attributes.range;
            return range && typeof range === "object" && "start" in range && "end" in range
              ? { "data-range": `${String(range.start)}-${String(range.end)}` }
              : {};
          },
        },
      },
    },
    {
      // A locked block's Markdown as read and the text in front of its first line (indent, quote
      // marks, a list marker), so it's written back exactly. Callouts, named blocks and source
      // blocks keep theirs so one sent as new is written the way it was read.
      types: [...LOCKED_TYPES, "opaque", "callout", "colonFence"],
      attributes: { exact: dataAttribute("exact"), front: dataAttribute("front") },
    },
    {
      // The marker a list was read with ("-", "*", "+", "." or ")"), or none on a list the editor
      // made, whose marker Core picks. Touching lists with the same marker are one list in the
      // file, so the editor joins them (`list-joins.ts`).
      types: LIST_TYPES,
      attributes: { marker: dataAttribute("marker") },
    },
    {
      // A heading's anchor is its ID, which `#anchor` links go to.
      types: ["heading"],
      attributes: {
        anchor: {
          default: null,
          parseHTML: (element) => element.getAttribute("id"),
          renderHTML: (attributes) =>
            typeof attributes.anchor === "string" ? { id: attributes.anchor } : {},
        },
      },
    },
    {
      // False when Core can't save the table's cells: it's then sent as its exact text. A table
      // made in the editor can be saved.
      types: ["table"],
      attributes: {
        editable: {
          default: true,
          parseHTML: (element) => element.getAttribute("data-editable") !== "false",
          renderHTML: (attributes) =>
            attributes.editable === false ? { "data-editable": "false" } : {},
        },
      },
    },
    {
      types: ["tableHeader", "tableCell"],
      attributes: {
        align: {
          default: null,
          parseHTML: (element) => element.style.textAlign || null,
          renderHTML: (attributes) =>
            typeof attributes.align === "string"
              ? { style: `text-align: ${attributes.align}` }
              : {},
        },
      },
    },
  ],
});

/** A callout's title, before its body. */
const CalloutTitle = Node.create({
  name: "calloutTitle",
  content: "inline*",
  // Before the paragraph's rule, which would take it too.
  parseHTML: () => [{ tag: "p[data-callout-title]", priority: 60 }],
  renderHTML: ({ HTMLAttributes }) => [
    "p",
    mergeAttributes(HTMLAttributes, {
      "data-callout-title": "",
      class: "nido-callout-title",
      // Shown in an empty title line (`globals.css`).
      "data-placeholder": "Title",
    }),
    0,
  ],
});

/** A callout (`> [!NOTE]`, or `:::{note}`): its kind, an optional title, and its body. */
const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "calloutTitle? block*",
  defining: true,
  addAttributes: () => ({
    kind: {
      default: "note",
      parseHTML: (element) => element.getAttribute("data-callout"),
      renderHTML: (attributes) => ({ "data-callout": text(attributes.kind) }),
    },
  }),
  parseHTML: () => [{ tag: "aside[data-callout]", contentElement: "div[data-callout-body]" }],
  renderHTML: ({ node, HTMLAttributes }) => {
    const kind = text(node.attrs.kind);
    return [
      "aside",
      mergeAttributes(HTMLAttributes, { class: "nido-callout" }),
      // The label isn't text of the Page: the caret never goes in it.
      ["p", { class: "nido-callout-kind", contenteditable: "false" }, blockLabel(kind)],
      ["div", { "data-callout-body": "" }, 0],
    ];
  },
  // As `renderHTML` draws it, its kind's name a button that opens the kind menu (`CalloutKindMenu`).
  addNodeView: () => (props) => {
    const { node } = props;
    const dom = document.createElement("aside");
    for (const [name, value] of Object.entries(props.HTMLAttributes)) {
      if (typeof value === "string") dom.setAttribute(name, value);
    }
    dom.classList.add("nido-callout");
    const line = document.createElement("p");
    line.className = "nido-callout-kind";
    line.setAttribute("contenteditable", "false");
    const label = document.createElement("span");
    label.textContent = blockLabel(text(node.attrs.kind));
    pickLabel(label, props.view.editable, "menu");
    line.append(label);
    const contentDOM = document.createElement("div");
    contentDOM.setAttribute("data-callout-body", "");
    dom.append(line, contentDOM);
    return {
      dom,
      contentDOM,
      // The body changes in place; a new kind draws the callout anew.
      update: (updated) => updated.sameMarkup(node),
      // The label's attributes follow whether the Page can be edited (`pickLabel`), and its menu
      // marks it open: neither is an edit.
      ignoreMutation: (mutation) => mutation.type !== "selection" && line.contains(mutation.target),
    };
  },
});

/**
 * A colon fence (`:::{name} argument`) whose name isn't a callout kind; Core makes those callouts.
 * It's drawn like a callout without its accent, with the argument as a title line.
 */
const ColonFence = Node.create({
  name: "colonFence",
  group: "block",
  // None when Backspace took the empty line of an empty one: it shows its label alone.
  content: "block*",
  defining: true,
  addAttributes: () => ({
    name: dataAttribute("name", "fence"),
    argument: dataAttribute("argument", "fence-argument"),
  }),
  parseHTML: () => [{ tag: "aside[data-fence]", contentElement: "div[data-fence-body]" }],
  renderHTML: ({ node, HTMLAttributes }) => {
    const argument = text(node.attrs.argument);
    return [
      "aside",
      mergeAttributes(HTMLAttributes, { class: "nido-callout nido-fence-plain" }),
      [
        "p",
        { class: "nido-callout-kind", contenteditable: "false" },
        blockLabel(text(node.attrs.name)),
      ],
      ...(argument
        ? [["p", { class: "nido-callout-title", contenteditable: "false" }, argument]]
        : []),
      ["div", { "data-fence-body": "" }, 0],
    ];
  },
});

/**
 * A code block. Its code keeps every space and line as typed and takes no marks. PageEditor draws
 * it with `CodeView` (`code-view.ts`).
 */
export const NidoCode = Node.create({
  name: "nidoCode",
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  addAttributes: () => ({
    language: dataAttribute("language"),
  }),
  parseHTML: () => [
    { tag: "div[data-nido-code]", contentElement: "code", preserveWhitespace: "full" },
  ],
  renderHTML: ({ HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, { "data-nido-code": "" }),
    ["pre", { class: "nido-code-block" }, ["code", {}, 0]],
  ],
});

/** What makes a label that opens the picker, or a callout's kind menu, a button Tab reaches. */
const PICK_BUTTON = {
  role: "button",
  tabindex: "0",
  // The picker's list, or the kind menu for a label marked `data-pick="menu"` (`pickLabel`).
  "aria-haspopup": "listbox",
  // Its picker sets it while open (`SourcePickerHost`).
  "aria-expanded": "false",
};

/**
 * Makes `label` open the picker (`SourcePicker`), or with `opens` "menu" a callout's kind menu
 * (`CalloutKindMenu`). It's a button Tab reaches only where the Page can be edited, and plain text
 * elsewhere.
 */
export function pickLabel(label: HTMLElement, editable: boolean, opens?: "menu") {
  const menu = opens === "menu" || label.getAttribute("data-pick") === "menu";
  label.setAttribute("data-pick", menu ? "menu" : "");
  for (const [name, value] of Object.entries(PICK_BUTTON)) {
    const shown = name === "aria-haspopup" && menu ? "menu" : value;
    if (editable) label.setAttribute(name, shown);
    else label.removeAttribute(name);
  }
}

/**
 * Keeps the picker's labels in step with whether the Page can be edited. The node views ignore
 * changes to their label's attributes, so no block is drawn anew.
 */
const pickLabels = () =>
  new Plugin({
    view(view) {
      let editable = view.editable;
      return {
        update(updated) {
          if (updated.editable === editable) return;
          editable = updated.editable;
          for (const label of updated.dom.querySelectorAll<HTMLElement>("[data-pick]")) {
            pickLabel(label, editable);
          }
        },
      };
    },
  });

/** A block shown as source's label; with `pick`, the label that opens the picker. */
function labelAttributes(pick: boolean): Record<string, string> {
  const attributes: Record<string, string> = {
    class: "nido-source-kind",
    contenteditable: "false",
  };
  if (pick) attributes["data-pick"] = "";
  return attributes;
}

/** The `<pre>` of a block shown as source: code isn't prose, so no spell check or corrections. */
const CODE_BLOCK = {
  class: "nido-code-block",
  spellcheck: "false",
  autocapitalize: "off",
  autocorrect: "off",
};

/**
 * A block Nido shows as its source, such as HTML, a footnote or a `{mermaid}` fence, typed in as
 * plain text under a label naming its kind. A closed fence shows only its body, and `name` keeps
 * the fence's name.
 */
const Opaque = Node.create({
  name: "opaque",
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  addAttributes: () => ({
    label: dataAttribute("label", "opaque"),
    name: dataAttribute("name", "fence"),
  }),
  parseHTML: () => [
    { tag: "div[data-opaque]", contentElement: "code", preserveWhitespace: "full" },
  ],
  // A copy's: the node view draws the label for the Page it can or can't be edited on.
  renderHTML: ({ node, HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, { class: "nido-opaque" }),
    ["span", labelAttributes(node.attrs.name !== null), text(node.attrs.label)],
    ["pre", CODE_BLOCK, ["code", {}, 0]],
  ],
  addNodeView: () => (props) => {
    const dom = document.createElement("div");
    for (const [name, value] of Object.entries(
      mergeAttributes(props.HTMLAttributes, { class: "nido-opaque" }),
    )) {
      if (typeof value === "string") dom.setAttribute(name, value);
    }
    const label = document.createElement("span");
    for (const [name, value] of Object.entries(labelAttributes(false)))
      label.setAttribute(name, value);
    // A closed fence's kind can change: its label opens the picker.
    if (props.node.attrs.name !== null) pickLabel(label, props.view.editable);
    label.textContent = text(props.node.attrs.label);
    const pre = document.createElement("pre");
    for (const [name, value] of Object.entries(CODE_BLOCK)) pre.setAttribute(name, value);
    const contentDOM = document.createElement("code");
    pre.append(contentDOM);
    dom.append(label, pre);
    const { node } = props;
    return {
      dom,
      contentDOM,
      // The text changes in place; other attributes draw the block anew.
      update: (updated) => updated.sameMarkup(node),
      ignoreMutation: (mutation) => mutation.type === "attributes" && mutation.target === label,
    };
  },
  addProseMirrorPlugins: () => [pickLabels()],
});

/**
 * Where a link goes. An item's `href` is its public address and `route` the router's; `path` and
 * `itemId` say which item. A broken link has no `href`, and its `title` says why.
 */
const linkAttributes = () => ({
  kind: dataAttribute("kind", "link"),
  href: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute("href") },
  route: dataAttribute("route"),
  /** An item link's Nest path and ID (null before it has one), for the tab it may open in. */
  path: dataAttribute("path"),
  itemId: dataAttribute("itemId", "item-id"),
  title: { default: null, parseHTML: (element: HTMLElement) => element.getAttribute("title") },
});

/** A link's element: `content` is 0 for a mark's, the text it shows for a wiki link's. */
function linkElement(
  kind: unknown,
  attributes: Record<string, unknown>,
  content: 0 | string,
): DOMOutputSpec {
  if (kind === "external") {
    return ["a", { ...attributes, target: "_blank", rel: "noopener noreferrer" }, content];
  }
  if (kind === "broken") {
    return [
      "a",
      mergeAttributes(attributes, {
        class: "nido-link-broken",
        role: "link",
        tabindex: "0",
      }),
      content,
    ];
  }
  return ["a", attributes, content];
}

/**
 * A save sends back the link's `href` and title as written (`rawHref`, `rawTitle`), unchanged: a
 * title Nido wrote holds the linked Page's ID.
 */
const NidoLink = Mark.create({
  name: "nidoLink",
  priority: 1000,
  inclusive: false,
  addAttributes: () => ({
    ...linkAttributes(),
    rawHref: dataAttribute("rawHref", "raw-href"),
    rawTitle: dataAttribute("rawTitle", "raw-title"),
  }),
  parseHTML: () => [{ tag: "a[data-link]" }],
  renderHTML: ({ mark, HTMLAttributes }) => linkElement(mark.attrs.kind, HTMLAttributes, 0),
});

/**
 * A wiki link (`[[target|label]]`) is one piece the cursor can't go inside. It shows its label,
 * else its target, and keeps its `source` so a save writes it back unchanged.
 */
const NidoWikiLink = Node.create({
  name: "nidoWikiLink",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => ({
    ...linkAttributes(),
    source: dataAttribute("source"),
    label: shownText(),
  }),
  // Before the link mark's rule, which would take the element as a link around text.
  parseHTML: () => [{ tag: "a[data-nido-wiki]", priority: 60 }],
  renderHTML: ({ node, HTMLAttributes }) =>
    linkElement(
      node.attrs.kind,
      mergeAttributes(HTMLAttributes, { "data-nido-wiki": "" }),
      text(node.attrs.label),
    ),
  // A copy's plain text holds what it shows, as it did when it was text.
  renderText: ({ node }) => text(node.attrs.label),
});

/**
 * Pasted Markdown shown as its text, such as a wiki link or an image. A save writes it back as
 * written, not as text, so it keeps working. `kind` says what it was.
 */
const NidoWritten = Mark.create({
  name: "nidoWritten",
  // Text typed right after it is text.
  inclusive: false,
  addAttributes: () => ({ kind: dataAttribute("kind", "nido-written") }),
  parseHTML: () => [{ tag: "span[data-nido-written]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", HTMLAttributes, 0],
});

/**
 * A heading can't hold a line break, so Shift+Enter and Mod+Enter start a new block there, as Enter
 * does. Elsewhere the line break's own keys take them.
 */
const HeadingBreak = Extension.create({
  name: "nidoHeadingBreak",
  priority: 101,
  addKeyboardShortcuts() {
    const newBlock = () => this.editor.isActive("heading") && this.editor.commands.splitBlock();
    return { "Shift-Enter": newBlock, "Mod-Enter": newBlock };
  },
});

/** Inline HTML (`<kbd>`): shown as its source, one piece that a save writes back unchanged. */
const NidoHtml = Node.create({
  name: "nidoHtml",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => ({ source: shownText() }),
  parseHTML: () => [{ tag: "span[data-nido-html]" }],
  renderHTML: ({ node }) => ["span", { "data-nido-html": "" }, text(node.attrs.source)],
  renderText: ({ node }) => text(node.attrs.source),
});

/** Return true if the paragraph contains at least one image and nothing else except whitespace. */
function holdsOnlyImages(paragraph: ProseMirrorNode): boolean {
  let images = 0;
  let others = 0;
  paragraph.forEach((child) => {
    if (child.type.name === "nidoImage") images += 1;
    else if (child.type.name !== "hardBreak" && (!child.isText || child.text?.trim() !== ""))
      others += 1;
  });
  return images > 0 && others === 0;
}

/**
 * CSS can't tell whether an image shares a paragraph with text. Mark paragraphs that contain only
 * images so they get block spacing.
 */
const markImageParagraphs = () =>
  new Plugin<DecorationSet>({
    state: {
      init: (_, { doc }) => imageParagraphs(doc),
      apply: (transaction, marked) =>
        transaction.docChanged ? imageParagraphs(transaction.doc) : marked,
    },
    props: {
      decorations(state) {
        return this.getState(state);
      },
    },
  });

function imageParagraphs(doc: ProseMirrorNode): DecorationSet {
  const marked: Decoration[] = [];
  doc.descendants((node, position) => {
    if (!node.isTextblock) return true;
    if (node.type.name === "paragraph" && holdsOnlyImages(node)) {
      marked.push(
        Decoration.node(position, position + node.nodeSize, { class: "nido-image-only" }),
      );
    }
    return false;
  });
  return DecorationSet.create(doc, marked);
}

/**
 * An image in the Nest loads from `src`. One elsewhere is never loaded, so the Page doesn't tell
 * another site it was read: it shows as a box that opens `href`. A broken one shows its alt text in
 * a box whose `title` says why.
 */
const NidoImage = Node.create({
  name: "nidoImage",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => ({
    src: dataAttribute("src"),
    href: dataAttribute("href"),
    alt: dataAttribute("alt"),
    title: dataAttribute("title"),
    /** The image's Markdown, which a save writes back unchanged. */
    source: dataAttribute("source"),
  }),
  parseHTML: () => [{ tag: "[data-nido-image]" }],
  renderHTML: ({ node, HTMLAttributes }) => {
    const { src, href, alt, title } = node.attrs;
    const attributes = mergeAttributes(HTMLAttributes, { "data-nido-image": "" });
    if (typeof src === "string") return ["img", { ...attributes, src, alt: text(alt) }];
    if (typeof href === "string") {
      return [
        "a",
        {
          ...attributes,
          href,
          target: "_blank",
          rel: "noopener noreferrer",
          class: "nido-image-box",
        },
        text(alt) || href,
      ];
    }
    return [
      "span",
      { ...attributes, class: "nido-image-box nido-image-broken", title: text(title) },
      text(alt),
    ];
  },
  addProseMirrorPlugins: () => [markImageParagraphs()],
});

/** Every extension a Page shows with; `code` replaces the plain code node, as PageEditor does. */
export function pageExtensions(code: AnyExtension = NidoCode): AnyExtension[] {
  return [
    PageKit.configure({
      // A Page uses the shared code node and Nido's links. Markdown can't store a trailing
      // paragraph. Underline is written `<u>…</u>`.
      codeBlock: false,
      code: false,
      paragraph: false,
      link: false,
      trailingNode: false,
    }),
    // Markdown lets inline code sit inside bold, italic, underline, strike and links; the stock
    // mark excludes them all.
    Code.extend({ excludes: "" }),
    // Keep the paragraph's whitespace, or ProseMirror turns a Markdown soft break ("\n" text) into
    // a hard break when it re-reads the paragraph from the DOM.
    Paragraph.extend({ whitespace: "pre" }),
    // No table view: its wrapper div would put the table a level away from the block's attributes.
    // A table can be selected whole, as Backspace right below it does first.
    TableKit.configure({
      table: { resizable: false, View: null, allowTableNodeSelection: true },
      tableCell: false,
      tableHeader: false,
    }),
    // A Markdown cell is one line, so a cell holds one paragraph. The shortcuts and Markdown rules
    // that would make a list, a quote, a heading or code do nothing there.
    TableCell.extend({ content: "paragraph" }),
    TableHeader.extend({ content: "paragraph" }),
    BlockAttributes,
    CalloutTitle,
    Callout,
    ColonFence,
    code,
    Opaque,
    NidoLink,
    NidoImage,
    NidoWikiLink,
    NidoHtml,
    NidoWritten,
    HeadingBreak,
  ];
}
