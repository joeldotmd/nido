import type { PageDocument } from "@nido/core/content-contract";
import { pageBody, textWithEdits } from "@nido/core/page-text";
import { getSchema, getTextSerializersFromSchema } from "@tiptap/react";
import { DOMSerializer, type Node as ProseMirrorNode, type Schema } from "@tiptap/pm/model";
import type { SaveTarget } from "../save-queue";
import { asNew, ID_LINE, type Blocks } from "./block-actions";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { PageEditsError, pageEditsSince, type WrittenAs } from "./page-edits";
import { unsavedEdits } from "./page-save";
import { pageExtensions } from "./page-schema";
import { isList, isListItem } from "./tiptap-to-page-blocks";
import { pageSaveQueues } from "./use-page-saving";

/**
 * Prepare HTML, Markdown, and plain text for a page or a range of blocks. Omit page properties from
 * the Markdown. Load the Core writer and editor schema only when someone first copies content
 * (`use-page-copy.ts`).
 */
export type PageCopies = { html: string; markdown: string; plainText: string };

/** An inline piece's words: a line break's line, an image's alt text, a wiki link's label. */
function inlineText(node: ProseMirrorNode): string {
  const serializer = getTextSerializersFromSchema(node.type.schema)[node.type.name];
  if (serializer)
    return serializer({ node, pos: 0, parent: node, index: 0, range: { from: 0, to: 0 } });
  const alt: unknown = node.attrs.alt;
  return typeof alt === "string" ? alt : "";
}

/** `node`'s words, a line for each block, row and line break; a tab between a row's cells. */
function linesOf(node: ProseMirrorNode): string {
  if (node.isTextblock) return node.textBetween(0, node.content.size, undefined, inlineText);
  if (node.type.name === "tableRow") return node.children.map(linesOf).join("\t");
  return node.children
    .map(linesOf)
    .filter((lines) => lines !== "")
    .join("\n");
}

/** A Page's words only, no formatting: a blank line between its blocks. */
export function plainTextOf(doc: ProseMirrorNode): string {
  return doc.children
    .map(linesOf)
    .filter((lines) => lines !== "")
    .join("\n\n");
}

/** `address` in full, or as written where the browser can't read it, as `http://`. */
function fullAddress(address: string): string {
  try {
    return new URL(address, location.href).href;
  } catch {
    return address;
  }
}

/** Drop editor styling and a block's place in its file. Pasting into a page needs the rest. */
const EDITOR_ATTRIBUTE =
  /^(?:class|contenteditable|data-(?:key|block-id|range|front|marker|placeholder|pick))$/u;

/**
 * Write formatted HTML with the attributes a page reads when it's pasted there. Give links and
 * images full addresses so they also work in other apps.
 */
export function htmlOf(doc: ProseMirrorNode): string {
  const box = document.createElement("div");
  box.append(DOMSerializer.fromSchema(doc.type.schema).serializeFragment(doc.content));
  for (const element of box.querySelectorAll("*")) {
    for (const name of element.getAttributeNames()) {
      if (EDITOR_ATTRIBUTE.test(name)) element.removeAttribute(name);
    }
    // Pasting a block shown as source needs its original fence lines.
    const exact = element.getAttribute("data-exact");
    if (exact !== null) {
      if (element.hasAttribute("data-opaque"))
        element.setAttribute("data-exact", exact.replace(ID_LINE, ""));
      else element.removeAttribute("data-exact");
    }
    for (const name of ["href", "src"]) {
      const address = element.getAttribute(name);
      if (address !== null) element.setAttribute(name, fullAddress(address));
    }
  }
  return box.innerHTML;
}

let schema: Schema | null = null;
/** Build the editor schema on the first copy without pending edits, then reuse it. */
const pageSchema = () => (schema ??= getSchema(pageExtensions()));

/**
 * The copies of what the Page at `target` shows now. With edits not saved yet, the open editor's
 * document, and its Markdown as a save would write it, or its plain text where Core couldn't write
 * the edits. Otherwise the Page as `read` reads it now, drawn as Page mode draws it with `links`.
 */
export async function pageCopies(
  target: SaveTarget,
  read: () => Promise<PageDocument>,
  links: () => PageLinks,
): Promise<PageCopies> {
  const queue = pageSaveQueues.get(target);
  const unsaved = queue?.unsaved;
  let doc: ProseMirrorNode;
  let markdown: string | null;
  if (queue && unsaved) {
    const { from, edits } = unsavedEdits(unsaved.changes, unsaved.start, queue.start);
    const text = textWithEdits(from.text, edits);
    doc = unsaved.changes;
    markdown = text === null ? null : pageBody(text);
  } else {
    const document = await read();
    doc = pageSchema().nodeFromJSON(pageDocumentToTiptap(document, links()));
    markdown = pageBody(document.text);
  }
  const plainText = plainTextOf(doc);
  return { html: htmlOf(doc), markdown: markdown ?? plainText, plainText };
}

/** Remove block IDs. Reuse unchanged nodes so we can look up their original Markdown. */
function withoutIds(node: ProseMirrorNode): ProseMirrorNode {
  if (node.isTextblock || node.isLeaf)
    return node.attrs.blockId ? asNew(node, node.children) : node;
  const content = node.children.map(withoutIds);
  const same = !node.attrs.blockId && content.every((child, index) => child === node.child(index));
  return same ? node : asNew(node, content);
}

/**
 * Copy the current blocks, including unsaved edits, without their IDs. Reuse the original Markdown
 * where possible. Wrap copied list items in a separate list.
 */
export function blockCopies(
  doc: ProseMirrorNode,
  { from, to }: Blocks,
  writtenAs: WrittenAs,
): PageCopies {
  const { parent } = doc.resolve(from);
  const nodes = doc.slice(from, to).content.content.map(withoutIds);
  const list = nodes[0] !== undefined && isListItem(nodes[0]) ? asNew(parent, nodes) : null;
  // Restart numbered lists at 1.
  const start = list && "start" in list.attrs ? { ...list.attrs, start: 1 } : list?.attrs;
  const copied = doc.type.create(null, list ? list.type.create(start, list.content) : nodes);
  const plainText = plainTextOf(copied);
  return { html: htmlOf(copied), markdown: markdownOf(copied, writtenAs) ?? plainText, plainText };
}

/**
 * Write the copied blocks as Markdown on an empty page. Return null if the writer can't represent
 * them.
 */
function markdownOf(doc: ProseMirrorNode, writtenAs: WrittenAs): string | null {
  try {
    // Rewrite lists to avoid inserting a blank line between a parent item and its nested list.
    const written: WrittenAs = (node) => (isList(node) ? undefined : writtenAs(node));
    const empty = doc.type.create(null, doc.type.schema.nodes.paragraph?.create());
    return textWithEdits("", pageEditsSince(empty, doc, written))?.trimEnd() ?? null;
  } catch (error) {
    if (error instanceof PageEditsError) return null;
    throw error;
  }
}
