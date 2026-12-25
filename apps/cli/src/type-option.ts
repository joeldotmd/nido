import { ITEM_TYPES, itemTypeNamed, type ItemType, type TrashShow } from "@nido/core";
import { listOf } from "./usage-error.js";

const TYPES = listOf(
  ITEM_TYPES.map((type) => (type === "folder" ? "folder (or directory)" : type)),
  "disjunction",
);

/** The `--type` words in backticks, for the refusal: "`page`, … `markdown` or `reference`". */
const TYPE_WORDS = ITEM_TYPES.map((type) =>
  type === "folder" ? "`folder` (or `directory`)" : `\`${type}\``,
);
const TYPE_CHOICES = `${TYPE_WORDS.slice(0, -1).join(", ")} or ${TYPE_WORDS.at(-1)}`;

export const TYPE_OPTION_DESCRIPTION = `Only show this kind of item: ${TYPES}; repeatable`;

/**
 * The types `--type` names for `nido <command>`, or the problem with the first word that isn't
 * one. cac gives a string, or an array when the option is repeated.
 */
export function typeOptionValue(
  command: string,
  value: unknown,
): { types: ItemType[] } | { problem: string } {
  const types: ItemType[] = [];
  for (const word of value === undefined ? [] : [value].flat().map(String)) {
    const type = itemTypeNamed(word);
    if (!type) {
      return {
        problem: `Unable to run \`nido ${command}\`: \`--type\` does not accept \`${word}\`. Use ${TYPE_CHOICES}.`,
      };
    }
    types.push(type);
  }
  return { types };
}

/**
 * The `-t` help for `nido trash list` and `nido trash empty`, which take `page` or `project`: the
 * lists that have a Trash.
 */
export const TRASH_TYPE_OPTION_DESCRIPTION = "Filter trash by type";

/** The `-t` word that names each list's Trash, for a command to repeat back. */
export const TRASH_SHOW_TYPES: Record<Exclude<TrashShow, "all">, string> = {
  pages: "page",
  projects: "project",
};

/**
 * The Trash `--type` names for `nido trash <action>`: "all" with none, "pages" when one is `page`
 * (Pages' Trash holds Projects too), else "projects". Or the problem with the first word that
 * isn't one.
 */
export function trashTypeOptionValue(
  command: string,
  value: unknown,
): { show: TrashShow } | { problem: string } {
  const words = value === undefined ? [] : [value].flat().map(String);
  const wrong = words.find((word) => word !== "page" && word !== "project");
  if (wrong !== undefined) {
    return {
      problem: `Unable to run \`nido ${command}\`: \`--type\` does not accept \`${wrong}\`. Use \`page\` or \`project\`.`,
    };
  }
  if (words.length === 0) return { show: "all" };
  return { show: words.includes("page") ? "pages" : "projects" };
}
