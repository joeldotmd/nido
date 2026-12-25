import { type Tag, tagHighlighter, tags as t } from "@lezer/highlight";

/**
 * The code colors, each a `--syntax-*` variable in tokens.css, so code changes color with the theme
 * without being colored again.
 */
export const syntaxColors = [
  "text",
  "comment",
  "string",
  "regexp",
  "constant",
  "keyword",
  "operator",
  "punctuation",
  "variable",
  "property",
  "function",
  "type",
  "tag",
  "heading",
  "link",
  "inserted",
  "deleted",
  "changed",
  "invalid",
] as const;

export type SyntaxColor = (typeof syntaxColors)[number];

/** The class that gives code a color; tokens.css sets it to the color's variable. */
export function syntaxClass(color: SyntaxColor): string {
  return `nido-syntax-${color}`;
}

/**
 * The color of each Lezer tag. A tag left out takes its parent's color, and a modified tag such as
 * `definition(variableName)` takes its base tag's.
 */
const tagColors: [Tag | readonly Tag[], SyntaxColor][] = [
  [[t.content, t.name, t.list, t.emphasis, t.strong, t.strikethrough], "text"],
  [t.contentSeparator, "punctuation"],
  [[t.comment, t.meta, t.documentMeta], "comment"],
  [[t.literal, t.string, t.attributeValue, t.quote], "string"],
  [[t.regexp, t.escape], "regexp"],
  [[t.number, t.bool, t.null, t.atom, t.self, t.unit, t.color, t.monospace], "constant"],
  [t.constant(t.variableName), "constant"],
  [[t.keyword, t.processingInstruction], "keyword"],
  [t.operator, "operator"],
  [t.punctuation, "punctuation"],
  [[t.variableName, t.labelName], "variable"],
  [[t.propertyName, t.attributeName], "property"],
  [[t.function(t.variableName), t.function(t.propertyName), t.macroName, t.annotation], "function"],
  [[t.typeName, t.className, t.namespace], "type"],
  [t.tagName, "tag"],
  [t.heading, "heading"],
  [[t.link, t.url], "link"],
  [t.inserted, "inserted"],
  [t.deleted, "deleted"],
  [t.changed, "changed"],
  [t.invalid, "invalid"],
];

/**
 * Colors code by its Lezer tags, in the editor and outside it. Give it to CodeMirror's
 * `syntaxHighlighting`, or to `highlightTree` for code shown without an editor.
 */
export const syntaxHighlighter = tagHighlighter(
  tagColors.map(([tag, color]) => ({ tag, class: syntaxClass(color) })),
);
