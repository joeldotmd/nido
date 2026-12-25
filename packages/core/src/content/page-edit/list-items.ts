/**
 * When marker width changes, shift continuation lines by the same amount to keep child blocks
 * inside the item.
 */

import type { ListMarker, SourceRange } from "../content-contract.js";

const ITEM_MARKER = /^(?:(\d{1,9})([.)])|([-*+]))/u;

/** The marker at the start of `line`, or null. */
export function markerOf(line: string): { text: string; number: number | null } | null {
  const match = ITEM_MARKER.exec(line);
  if (match === null) return null;
  return { text: match[0], number: match[1] === undefined ? null : Number(match[1]) };
}

/** The largest number a list item can carry: Markdown reads a longer one as text. */
export const MAX_ITEM_NUMBER = 999_999_999;

/** A numbered list would need a number past `MAX_ITEM_NUMBER`. */
export class ItemNumberTooLarge extends Error {
  constructor(
    /** The groups whose writing made the list, by index; empty when the writer threw. */
    readonly groups: number[] = [],
  ) {
    super(`A numbered list can't count past ${MAX_ITEM_NUMBER}.`);
    this.name = "ItemNumberTooLarge";
  }
}

/** The marker an item gets in a list: the bullet, or its number and the character after it. */
export function itemMarker(marker: ListMarker, number: number): string {
  if (marker !== "." && marker !== ")") return marker;
  if (number > MAX_ITEM_NUMBER) throw new ItemNumberTooLarge();
  return `${number}${marker}`;
}

/**
 * Count one space after a bare marker or when more than four follow. Extra indentation can start
 * code.
 */
export function contentIndent(firstLine: string): number {
  const marker = markerOf(firstLine);
  if (marker === null) return 0;
  const spaces = /^ */u.exec(firstLine.slice(marker.text.length))![0].length;
  const rest = firstLine.slice(marker.text.length + spaces);
  return marker.text.length + (rest === "" || spaces > 4 || spaces === 0 ? 1 : spaces);
}

/**
 * Shift only lines with the full item indent after the prefix. Leave shorter blank or lazy
 * continuations alone.
 */
export function shiftedLine(line: string, prefix: string, indent: number, by: number): string {
  if (by === 0 || !line.startsWith(prefix + " ".repeat(indent))) return line;
  const rest = line.slice(prefix.length);
  return prefix + (by > 0 ? " ".repeat(by) + rest : rest.slice(-by));
}

/** An item's text at the top level with another marker; its later lines follow the width. */
export function remarked(item: string, marker: string): string {
  const lines = item.split("\n");
  const first = lines[0]!;
  const old = markerOf(first);
  if (old === null || old.text === marker) return item;
  const indent = contentIndent(first);
  const by = marker.length - old.text.length;
  return [
    marker + first.slice(old.text.length),
    ...lines.slice(1).map((line) => shiftedLine(line, "", indent, by)),
  ].join("\n");
}

const LINE_FRONT = /[ \t>]*/uy;

/** Where an item's marker is: at its start, or on the line after its ID comment. */
export function markerStart(text: string, item: { id: string | null; range: SourceRange }): number {
  if (item.id === null) return item.range.start;
  const line = text.indexOf("\n", item.range.start) + 1;
  LINE_FRONT.lastIndex = line;
  return line + LINE_FRONT.exec(text)![0].length;
}
