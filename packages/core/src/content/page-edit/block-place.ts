/** Strip the original container prefixes before fitting a block to its new position. */

import { textWithoutContainers } from "../container-text.js";

/** Only indent and quote marks, the part of a line a container owns. */
const CONTAINER_TEXT = /^[ \t>]*$/u;

/** The text in front of `offset` on its line. */
export function frontAt(text: string, offset: number): string {
  return text.slice(text.lastIndexOf("\n", offset - 1) + 1, offset);
}

/** Whether `front` holds only indent and quote marks, no list marker. */
export function isContainerText(front: string): boolean {
  return CONTAINER_TEXT.test(front);
}

/** What later lines carry: a list marker becomes spaces, and indent and quote marks stay. */
export function continuationOf(front: string): string {
  return front.replace(/[^>\s]/gu, " ");
}

/**
 * Takes the place's front off each later line with the lining up's own rule
 * (`textWithoutContainers`), so a block reads the same here and there.
 */
export function withoutPlace(text: string, front: string): string {
  const source = front + text;
  return textWithoutContainers(source, { start: front.length, end: source.length });
}

/**
 * Later lines get `prefix`; the first line already has its front. A blank line gets the prefix
 * without its trailing spaces, so it keeps its `>` inside a quote. Lines end in `\n`.
 */
export function fitToPlace(text: string, prefix: string): string {
  if (prefix === "") return text;
  const blank = prefix.trimEnd();
  return text
    .split("\n")
    .map((line, index) => (index === 0 ? line : line === "" ? blank : prefix + line))
    .join("\n");
}
