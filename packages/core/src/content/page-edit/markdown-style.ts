/** How Nido writes Markdown. One value, so a setting can replace it later. */
export type MarkdownStyle = {
  /** The marker of a list item in a bulleted list. */
  bullet: "-" | "*" | "+";
  /** The character after a numbered item's number. */
  ordered: "." | ")";
  /** The marker of italic and bold text. */
  emphasis: "*" | "_";
  /** The fence of a code block. */
  fence: "`" | "~";
  /** The character of a divider, written three times. */
  rule: "-" | "*" | "_";
};

/** Nido's style for now. */
export const NIDO_MARKDOWN_STYLE: MarkdownStyle = {
  bullet: "-",
  ordered: ".",
  emphasis: "*",
  fence: "`",
  rule: "-",
};
