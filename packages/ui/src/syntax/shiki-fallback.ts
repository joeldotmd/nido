// Colors for the languages CodeMirror doesn't have, which chat colors with Shiki. The map gives
// TextMate scopes the same `--syntax-*` variables that Lezer tags get. Keep it in step with
// `tagColors` in highlighter.ts by hand: a scope takes the color of the Lezer tag that means the
// same thing.
import type { SyntaxColor } from "./highlighter";
import { shikiLanguageNames } from "./shiki-languages";

/**
 * The color of each scope. The most specific scope that matches wins, and a scope left out takes
 * its parent's color.
 */
export const shikiScopeColors: [readonly string[], SyntaxColor][] = [
  [["markup.italic", "markup.bold", "markup.strikethrough"], "text"],
  [["comment", "punctuation.definition.comment", "meta.tag.sgml.doctype"], "comment"],
  [
    [
      "string",
      "string.quoted",
      "string.template",
      "punctuation.definition.string",
      "markup.quote",
      "string.quoted.double.html",
    ],
    "string",
  ],
  [
    [
      "string.regexp",
      "constant.character.escape",
      "constant.other.character-class.regexp",
      "keyword.operator.quantifier.regexp",
      "punctuation.definition.group.regexp",
    ],
    "regexp",
  ],
  [
    [
      "constant",
      "constant.numeric",
      "constant.language",
      "constant.character",
      "constant.other",
      "constant.other.color",
      "support.constant",
      "variable.other.constant",
      "variable.other.enummember",
      "variable.language",
      "keyword.other.unit",
      "markup.inline.raw",
      "markup.fenced_code",
      "markup.raw",
      "support.constant.property-value",
      "entity.other.attribute-name.pseudo-class",
      "entity.other.attribute-name.pseudo-element",
    ],
    "constant",
  ],
  [
    [
      "keyword",
      "keyword.control",
      "keyword.other",
      "storage",
      "storage.type",
      "storage.modifier",
      "keyword.operator.new",
      "keyword.operator.expression",
      "keyword.operator.word",
      "keyword.operator.logical.python",
      "meta.preprocessor",
      "punctuation.definition.directive",
      "punctuation.definition.list.begin.markdown",
      "markup.list",
    ],
    "keyword",
  ],
  [
    ["keyword.operator", "keyword.operator.assignment", "punctuation.accessor.optional"],
    "operator",
  ],
  [
    [
      "punctuation",
      "punctuation.separator",
      "punctuation.terminator",
      "punctuation.accessor",
      "punctuation.definition.tag",
      "punctuation.section",
      "meta.brace",
    ],
    "punctuation",
  ],
  [
    [
      "variable",
      "variable.other",
      "variable.other.readwrite",
      "variable.parameter",
      "entity.name.label",
      "entity.other.attribute-name.id",
    ],
    "variable",
  ],
  [
    [
      "variable.other.property",
      "variable.other.object.property",
      "support.variable.property",
      "support.type.property-name",
      "meta.object-literal.key",
      "entity.other.attribute-name",
      "entity.name.tag.yaml",
      "entity.name.variable.field",
    ],
    "property",
  ],
  [
    [
      "entity.name.function",
      "support.function",
      "variable.function",
      "entity.name.function.decorator",
      "meta.decorator",
      "punctuation.decorator",
      "entity.name.function.macro",
      "storage.type.annotation",
    ],
    "function",
  ],
  [
    [
      "entity.name.type",
      "entity.name.class",
      "entity.name.namespace",
      "entity.name.type.module",
      "entity.other.inherited-class",
      "entity.other.attribute-name.class",
      "support.type",
      "support.class",
      "storage.type.primitive",
      "storage.type.built-in",
    ],
    "type",
  ],
  [["entity.name.tag", "support.class.component", "entity.name.tag.namespace"], "tag"],
  [["markup.heading", "entity.name.section"], "heading"],
  [["markup.underline.link", "string.other.link", "markup.link"], "link"],
  [["markup.inserted", "meta.diff.header.to-file"], "inserted"],
  [["markup.deleted", "meta.diff.header.from-file"], "deleted"],
  [["markup.changed"], "changed"],
  [["invalid", "invalid.illegal", "invalid.deprecated"], "invalid"],
];

const variable = (color: SyntaxColor) => `var(--syntax-${color})`;

/**
 * The Shiki theme, for light and dark alike: it colors with the `--syntax-*` variables, which
 * change with the theme, so code needs no second pass.
 */
export const shikiSyntaxTheme = {
  name: "nido",
  type: "light" as const,
  fg: variable("text"),
  bg: "transparent",
  settings: shikiScopeColors.map(([scope, color]) => ({
    scope: [...scope],
    settings: { foreground: variable(color) },
  })),
};

let lookup: Set<string> | null = null;

/**
 * Whether a code block names a language only Shiki colors, by ID or alias, case ignored. Answering
 * loads nothing.
 */
export function isShikiLanguage(name: string | undefined): boolean {
  if (!name) return false;
  lookup ??= new Set(shikiLanguageNames.flatMap((line) => line.split(" ")));
  return lookup.has(name.trim().toLowerCase());
}
