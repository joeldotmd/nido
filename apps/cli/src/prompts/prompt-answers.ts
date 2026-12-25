import * as prompt from "@clack/prompts";

// Clack types prompt results loosely (`T | symbol | undefined`); these check them instead of asserting.

/**
 * A text prompt's answer: null when canceled, and an empty answer when the prompt gave none.
 * Clack types the result as `string | symbol | undefined`.
 */
export function textAnswer(value: unknown): string | null {
  if (prompt.isCancel(value)) return null;
  return typeof value === "string" ? value : "";
}

/** The offered value a choice prompt resolved with, or null when canceled. */
export function choiceAnswer<T extends string>(
  value: unknown,
  options: readonly { value: T }[],
): T | null {
  return options.find((option) => option.value === value)?.value ?? null;
}

/** The offered values a multiple-choice prompt resolved with, or null when canceled. */
export function choicesAnswer<T extends string>(
  value: unknown,
  options: readonly { value: T }[],
): T[] | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap((selected) =>
    options.filter((option) => option.value === selected).map((option) => option.value),
  );
}

/** The strings in a multiple-choice prompt's current or final value; anything else counts as none. */
export function selectedStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((selected): selected is string => typeof selected === "string")
    : [];
}
