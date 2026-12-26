import type { PageDocument } from "@nido/core/content-contract";
import { pageBody, textWithEdits } from "@nido/core/page-text";
import { getSchema, getTextSerializersFromSchema } from "@tiptap/react";
import { DOMSerializer, type Node as ProseMirrorNode, type Schema } from "@tiptap/pm/model";
import type { SaveTarget } from "../save-queue";
import { pageDocumentToTiptap, type PageLinks } from "./page-document-to-tiptap";
import { unsavedEdits } from "./page-save";
import { pageExtensions } from "./page-schema";
import { pageSaveQueues } from "./use-page-saving";

/**
 * A Page's copies: as HTML, as Markdown without its properties, and as its words only. This module
 * loads when a Page is first copied (`use-page-copy.ts`), as it brings Core's Page writer and the
 * editor's schema.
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

/** The editor's own attributes, which mean nothing where a copy is pasted. */
const EDITOR_ATTRIBUTE = /^(?:data-|class$|contenteditable$)/u;

/**
 * A Page as HTML, its formatting kept, for apps that take it. Links and images get the full
 * address, so they work where they're pasted.
 */
export function htmlOf(doc: ProseMirrorNode): string {
  const box = document.createElement("div");
  box.append(DOMSerializer.fromSchema(doc.type.schema).serializeFragment(doc.content));
  for (const element of box.querySelectorAll("*")) {
    for (const name of element.getAttributeNames()) {
      if (EDITOR_ATTRIBUTE.test(name)) element.removeAttribute(name);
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
