import { getMarkRange } from "@tiptap/react";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { LinkRange } from "./link-tint";
import type { LinkAnchor, LinkPlace } from "./LinkPopup";

/** Web addresses, which open in a new browser tab. Other schemes hand the link to another app. */
const WEB_SCHEME = /^https?:/iu;

/** Whether `href` is a web address, which opens in a new browser tab. */
export const isWebAddress = (href: string) => WEB_SCHEME.test(href.trim());

/**
 * Where `link` goes, as its popup says it; null for a link another app opens, such as `tel:` or
 * `obsidian://`, which gets no popup. A heading's text comes from the Page in `root`.
 */
export function linkPlace(link: HTMLAnchorElement, root: HTMLElement): LinkPlace | null {
  const href = link.getAttribute("href") ?? "";
  switch (link.dataset.link) {
    case "broken":
      return { kind: "broken", reason: link.getAttribute("title") ?? "" };
    case "external":
      return isWebAddress(href) ? { kind: "web", href } : null;
    case "fragment": {
      const id = CSS.escape(href.slice(1));
      const target = root.querySelector(`[id="${id}"], [data-block-id="${id}"]`);
      return { kind: "heading", text: target?.textContent?.trim() || href.slice(1) };
    }
    case "item":
      return { kind: "item", path: link.dataset.path ?? "" };
    default:
      return null;
  }
}

/** The link around the cursor, as the Menu key finds it, if the Page has one there. */
export function linkAtCursor(view: EditorView): HTMLAnchorElement | null {
  // The browser's selection first: the editor takes in a move made with the keys a moment later.
  const focus = view.dom.ownerDocument.getSelection()?.focusNode;
  const node =
    focus && view.dom.contains(focus) ? focus : view.domAtPos(view.state.selection.head).node;
  const element = node instanceof Element ? node : node.parentElement;
  const link = element?.closest("a[data-link]");
  return link instanceof HTMLAnchorElement && view.dom.contains(link) ? link : null;
}

/** Whether text is selected inside `link`, as a drag or a long press within it leaves it. */
export function selectedIn(link: HTMLElement): boolean {
  const selection = link.ownerDocument.getSelection();
  if (selection === null || selection.isCollapsed) return false;
  return link.contains(selection.anchorNode) && link.contains(selection.focusNode);
}

/** Under `link`'s first line, so a link that wraps gets its popup under where it starts. */
export function linkAnchor(link: HTMLElement): LinkAnchor {
  return {
    getBoundingClientRect: () => link.getClientRects()[0] ?? link.getBoundingClientRect(),
    contextElement: link,
  };
}

/** Where the link drawn as `link` lies in the editor's document, and whether it's a wiki link. */
export function linkRange(view: EditorView, link: HTMLElement): LinkRange | null {
  const { doc, schema } = view.state;
  if (link.hasAttribute("data-nido-wiki")) {
    // A wiki link is one node with no content: its place is the one just before it.
    const parent = link.parentNode;
    if (!parent) return null;
    const from = view.posAtDOM(parent, Array.prototype.indexOf.call(parent.childNodes, link));
    const node = doc.nodeAt(from);
    if (node?.type.name !== "nidoWikiLink") return null;
    return { from, to: from + node.nodeSize, wiki: true };
  }
  const type = schema.marks.nidoLink;
  if (!type) return null;
  const range = getMarkRange(doc.resolve(view.posAtDOM(link, 0)), type);
  return range ? { ...range, wiki: false } : null;
}

/**
 * Removes the link at `range` and keeps its text: a link mark comes off its text, and a wiki link
 * becomes the text it shows, with the marks it had. Changes nothing if no link is there.
 */
export function removeLink(state: EditorState, range: LinkRange): Transaction {
  const { tr, schema } = state;
  if (!range.wiki) {
    const type = schema.marks.nidoLink;
    if (!type || !state.doc.rangeHasMark(range.from, range.to, type)) return tr;
    return tr.removeMark(range.from, range.to, type);
  }
  const node = state.doc.nodeAt(range.from);
  if (node?.type.name !== "nidoWikiLink" || range.to !== range.from + node.nodeSize) return tr;
  const label = typeof node?.attrs.label === "string" ? node.attrs.label : "";
  if (!node || label === "") return tr.delete(range.from, range.to);
  return tr.replaceWith(range.from, range.to, schema.text(label, node.marks));
}

/** Whether the Page's rules, such as what can be typed in yet, let `transaction` through. */
export function allowed(state: EditorState, transaction: Transaction): boolean {
  return state.plugins.every(
    (plugin) => plugin.spec.filterTransaction?.call(plugin, transaction, state) ?? true,
  );
}
