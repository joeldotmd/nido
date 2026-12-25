import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { Extension } from "@tiptap/react";
import { isSentAsRead } from "./tiptap-to-page-blocks";

/** How far inside a wide table's edge the cell with the cursor is kept: past the 40px fade, and 8px. */
const CLEAR = 48;

/** The sides of a table with more columns past its edge. */
type Edges = { left: boolean; right: boolean };
/** Each wide table's place, with its sides that have more columns. A table that fits has none. */
type TableEdges = ReadonlyMap<number, Edges>;

const tableEdges = new PluginKey<TableEdges>("nidoTableCellView");

/** The row whose handle's menu is open, by its table's place and its index, tinted meanwhile. */
type PickedRow = { table: number; row: number } | null;

const pickedRow = new PluginKey<PickedRow>("nidoPickedRow");

/** The row a `pickRow` transaction asks for, or undefined on any other transaction. */
function askedRow(meta: unknown): PickedRow | undefined {
  if (typeof meta !== "object" || meta === null || !("place" in meta)) return undefined;
  const { place } = meta;
  if (place === null) return null;
  if (typeof place !== "object" || !("table" in place) || !("row" in place)) return undefined;
  const { table, row } = place;
  return typeof table === "number" && typeof row === "number" ? { table, row } : undefined;
}

/** Tints the row at `place` while its handle's menu is open, or no row with null. */
export function pickRow(view: EditorView, place: PickedRow) {
  view.dispatch(view.state.tr.setMeta(pickedRow, { place }).setMeta("addToHistory", false));
}

/** The cell with the cursor and its table's place, unless the table can't be typed in. */
function cursorCell(state: EditorState): { cell: number; table: number } | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.$from.sameParent(selection.$to)) {
    return null;
  }
  const { $from } = selection;
  // The cell holds the cursor's paragraph; its row and table are the two above it.
  const depth = $from.depth - 1;
  const role = depth > 2 ? $from.node(depth).type.spec.tableRole : null;
  if (role !== "cell" && role !== "header_cell") return null;
  if (isSentAsRead($from.node(depth - 2))) return null;
  return { cell: $from.before(depth), table: $from.before(depth - 2) };
}

/** The places of the tables in `doc`. */
function tablesIn(doc: ProseMirrorNode): number[] {
  const found: number[] = [];
  doc.descendants((node, position) => {
    if (node.type.spec.tableRole === "table") found.push(position);
    return !node.isTextblock && node.type.spec.tableRole !== "table";
  });
  return found;
}

/** The place of the table shown as `shown`, found from the DOM, without walking the document. */
function tableAt(view: EditorView, shown: HTMLElement): number | null {
  let inside: number;
  try {
    inside = view.posAtDOM(shown, 0);
  } catch {
    return null;
  }
  const $inside = view.state.doc.resolve(inside);
  for (let depth = $inside.depth; depth > 0; depth--) {
    if ($inside.node(depth).type.spec.tableRole !== "table") continue;
    const place = $inside.before(depth);
    return view.nodeDOM(place) === shown ? place : null;
  }
  return null;
}

function edgesOf(table: HTMLElement): Edges {
  const { scrollLeft, clientWidth, scrollWidth } = table;
  return { left: scrollLeft > 1, right: scrollLeft + clientWidth < scrollWidth - 1 };
}

const sameEdges = (one: Edges | undefined, other: Edges) =>
  (one?.left ?? false) === other.left && (one?.right ?? false) === other.right;

/** Measures the tables at `places`, and records the ones whose sides changed. */
function measure(view: EditorView, places: number[]) {
  const known = tableEdges.getState(view.state);
  const changed = new Map<number, Edges>();
  for (const place of places) {
    const shown = view.nodeDOM(place);
    if (!(shown instanceof HTMLElement)) continue;
    const edges = edgesOf(shown);
    if (!sameEdges(known?.get(place), edges)) changed.set(place, edges);
  }
  if (changed.size === 0) return;
  view.dispatch(view.state.tr.setMeta(tableEdges, changed).setMeta("addToHistory", false));
}

/** Scrolls `table` sideways just enough to show `cell` clear of its fade, its start first. */
function keepInView(table: HTMLElement, cell: HTMLElement) {
  if (table.scrollWidth <= table.clientWidth) return;
  const box = table.getBoundingClientRect();
  const shown = cell.getBoundingClientRect();
  let shift = Math.max(0, shown.right - (box.right - CLEAR));
  if (shown.left - shift < box.left + CLEAR) shift = shown.left - (box.left + CLEAR);
  if (shift !== 0) table.scrollLeft += shift;
}

/**
 * A wide table scrolls in its own box. Its sides with more columns carry `data-nido-more-left` and
 * `data-nido-more-right` for their fade, and the cursor's cell carries `nido-cursor-cell` for its
 * ring (`globals.css`). The cursor's cell is scrolled clear of the fade.
 */
export const TableCellView = Extension.create({
  name: "nidoTableCellView",

  addProseMirrorPlugins() {
    return [
      new Plugin<PickedRow>({
        key: pickedRow,
        state: {
          init: () => null,
          apply(tr, picked) {
            const asked = askedRow(tr.getMeta(pickedRow));
            if (asked !== undefined) return asked;
            if (picked === null || !tr.docChanged) return picked;
            const mapped = tr.mapping.mapResult(picked.table, 1);
            return mapped.deleted ? null : { table: mapped.pos, row: picked.row };
          },
        },
        props: {
          decorations(state) {
            const picked = pickedRow.getState(state) ?? null;
            const table = picked === null ? null : state.doc.nodeAt(picked.table);
            if (picked === null || table === null || picked.row >= table.childCount) return null;
            let start = picked.table + 1;
            for (let index = 0; index < picked.row; index++) start += table.child(index).nodeSize;
            const row = table.child(picked.row);
            return DecorationSet.create(state.doc, [
              Decoration.node(start, start + row.nodeSize, { class: "nido-picked-row" }),
            ]);
          },
        },
      }),
      new Plugin<TableEdges>({
        key: tableEdges,
        state: {
          init: () => new Map(),
          apply(tr, known) {
            const changed: unknown = tr.getMeta(tableEdges);
            if (!tr.docChanged && !(changed instanceof Map)) return known;
            const next = new Map<number, Edges>();
            for (const [place, edges] of known) {
              const mapped = tr.mapping.mapResult(place, 1);
              if (!mapped.deleted) next.set(mapped.pos, edges);
            }
            if (changed instanceof Map) {
              for (const [place, edges] of changed) next.set(place, edges);
            }
            for (const [place, edges] of next) if (!edges.left && !edges.right) next.delete(place);
            return next;
          },
        },
        props: {
          decorations(state) {
            const marks: Decoration[] = [];
            const at = cursorCell(state);
            const cell = at === null ? null : state.doc.nodeAt(at.cell);
            if (at !== null && cell !== null) {
              marks.push(
                Decoration.node(at.cell, at.cell + cell.nodeSize, { class: "nido-cursor-cell" }),
              );
            }
            for (const [place, edges] of tableEdges.getState(state) ?? []) {
              const table = state.doc.nodeAt(place);
              if (table === null || table.type.spec.tableRole !== "table") continue;
              const attributes: Record<string, string> = {};
              if (edges.left) attributes["data-nido-more-left"] = "";
              if (edges.right) attributes["data-nido-more-right"] = "";
              marks.push(Decoration.node(place, place + table.nodeSize, attributes));
            }
            return DecorationSet.create(state.doc, marks);
          },
        },
        view(view) {
          let frame: number | null = null;
          const measureAll = () => {
            frame = null;
            measure(view, tablesIn(view.state.doc));
          };
          const later = () => {
            frame ??= requestAnimationFrame(measureAll);
          };
          // A table scrolled. Scroll events don't bubble, so they're caught on the way down.
          const scrolled = (event: Event) => {
            const { target } = event;
            if (!(target instanceof HTMLElement) || target.tagName !== "TABLE") return;
            const place = tableAt(view, target);
            if (place !== null) measure(view, [place]);
          };
          view.dom.addEventListener("scroll", scrolled, true);
          // The Page got narrower or wider: a table may fit now, or not.
          const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(later);
          resized?.observe(view.dom);
          later();
          return {
            update(updated, previous) {
              if (!updated.state.doc.eq(previous.doc)) later();
              if (updated.state.selection.eq(previous.selection) || !updated.hasFocus()) return;
              const at = cursorCell(updated.state);
              if (at === null) return;
              const table = updated.nodeDOM(at.table);
              const cell = updated.nodeDOM(at.cell);
              if (table instanceof HTMLElement && cell instanceof HTMLElement)
                keepInView(table, cell);
            },
            destroy() {
              if (frame !== null) cancelAnimationFrame(frame);
              resized?.disconnect();
              view.dom.removeEventListener("scroll", scrolled, true);
            },
          };
        },
      }),
    ];
  },
});
