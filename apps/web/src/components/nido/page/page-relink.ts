import type { Mark, Node as ProseMirrorNode, Schema } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import type { JSONContent } from "@tiptap/react";

/**
 * Where a Page's links and images go, taken from a reading of the same file: a Page moved to
 * another folder is the same file, but its links and images now go from there. Each is known by
 * what it's written as, which a save sends back unchanged, so only where it goes changes: no block,
 * cursor or undo step does.
 */

/** What a link or image is written as, which the same Markdown keeps wherever it goes. */
function writtenAs(type: string, attrs: Record<string, unknown>): string {
  return type === "nidoLink"
    ? JSON.stringify([type, attrs.rawHref, attrs.rawTitle])
    : JSON.stringify([type, attrs.source]);
}

/** Each link and image in `content`, by what it's written as, with its attributes there. */
function targetsIn(
  content: JSONContent,
  targets = new Map<string, Record<string, unknown>>(),
): Map<string, Record<string, unknown>> {
  for (const mark of content.marks ?? []) {
    if (mark.type === "nidoLink" && mark.attrs)
      targets.set(writtenAs(mark.type, mark.attrs), mark.attrs);
  }
  if ((content.type === "nidoWikiLink" || content.type === "nidoImage") && content.attrs) {
    targets.set(writtenAs(content.type, content.attrs), content.attrs);
  }
  for (const child of content.content ?? []) targetsIn(child, targets);
  return targets;
}

const sameAttrs = (left: Record<string, unknown>, right: Record<string, unknown>) =>
  Object.keys({ ...left, ...right }).every((key) => (left[key] ?? null) === (right[key] ?? null));

/** `attrs` as `schema` has them for a node or mark of `type`, every default filled in. */
function fullAttrs(schema: Schema, type: string, attrs: Record<string, unknown>) {
  const mark = schema.marks[type];
  if (mark) return mark.create(attrs).attrs;
  return schema.nodes[type]?.create(attrs).attrs ?? attrs;
}

/**
 * Adds to `tr` the steps that make each link and image in its Page go where the one written the
 * same way in `content` goes. Returns true when it added any.
 */
export function relink(tr: Transaction, content: JSONContent): boolean {
  const targets = targetsIn(content);
  if (targets.size === 0) return false;
  const { schema } = tr.doc.type;
  const changed: { node: ProseMirrorNode; at: number; mark?: Mark; attrs: object }[] = [];
  tr.doc.descendants((node, at) => {
    const name = node.type.name;
    if (name === "nidoWikiLink" || name === "nidoImage") {
      const there = targets.get(writtenAs(name, node.attrs));
      const attrs = there && fullAttrs(schema, name, there);
      if (attrs && !sameAttrs(node.attrs, attrs)) changed.push({ node, at, attrs });
    }
    for (const mark of node.isText ? node.marks : []) {
      if (mark.type.name !== "nidoLink") continue;
      const there = targets.get(writtenAs("nidoLink", mark.attrs));
      const attrs = there && fullAttrs(schema, "nidoLink", there);
      if (attrs && !sameAttrs(mark.attrs, attrs)) changed.push({ node, at, mark, attrs });
    }
  });
  for (const { node, at, mark, attrs } of changed) {
    if (mark) {
      tr.removeMark(at, at + node.nodeSize, mark);
      tr.addMark(at, at + node.nodeSize, mark.type.create(attrs));
    } else {
      tr.setNodeMarkup(at, undefined, attrs, node.marks);
    }
  }
  return changed.length > 0;
}

/** The attributes that say where a link or image goes: read from where the file is, not written. */
const GOES_TO: Record<string, readonly string[]> = {
  nidoLink: ["kind", "href", "route", "path", "itemId", "title"],
  nidoWikiLink: ["kind", "href", "route", "path", "itemId", "title"],
  nidoImage: ["src", "href", "title"],
};

/**
 * Whether `left` and `right`, the attributes of a node or mark named `name`, are the same but for
 * where a link or image goes. That's ignored only for one written in the file: a save sends what
 * it's written as, never where it goes.
 */
function sameWritten(name: string, left: Record<string, unknown>, right: Record<string, unknown>) {
  const written = typeof (name === "nidoLink" ? left.rawHref : left.source) === "string";
  const goesTo = written ? (GOES_TO[name] ?? []) : [];
  return Object.keys({ ...left, ...right }).every(
    (key) => goesTo.includes(key) || (left[key] ?? null) === (right[key] ?? null),
  );
}

/**
 * Whether `start` and `current` are written the same, though their links and images may go
 * elsewhere, as after `relink`. A save leaves such a block out.
 */
export function sameAsWritten(start: ProseMirrorNode, current: ProseMirrorNode): boolean {
  if (start === current) return true;
  if (start.type !== current.type || start.text !== current.text) return false;
  if (start.childCount !== current.childCount || start.marks.length !== current.marks.length) {
    return false;
  }
  if (!sameWritten(start.type.name, start.attrs, current.attrs)) return false;
  const marksSame = start.marks.every((mark, index) => {
    const other = current.marks[index]!;
    return mark.type === other.type && sameWritten(mark.type.name, mark.attrs, other.attrs);
  });
  if (!marksSame) return false;
  for (let index = 0; index < start.childCount; index++) {
    if (!sameAsWritten(start.child(index), current.child(index))) return false;
  }
  return true;
}
