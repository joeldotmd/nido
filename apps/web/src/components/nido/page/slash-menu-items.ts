import type { IconRoleId } from "@nido/core/icon-roles";
import { CALLOUT_KINDS } from "./callout-kinds";
import type { PageKeyCommand } from "./page-keys";

/**
 * A row of the "/" menu that makes a block: its name, its icon, the block key that makes it, or
 * null for the divider, the table and the callout, which have none, and how its name previews the
 * block (`look`).
 */
export type SlashBlockRow = {
  id: string;
  name: string;
  icon: IconRoleId;
  command: PageKeyCommand | null;
  look: "text" | "list" | "quote" | "code" | "divider" | "heading";
  /** A heading's level; its name is drawn larger the higher the heading. */
  level?: number;
  /** Other names the filter finds it by, such as "h3". */
  aliases?: string[];
  /**
   * The callout's kind the row adds, shown after its name, as a kind's name typed in the filter
   * finds it; null adds a note.
   */
  kind?: string | null;
};

/** The "Headings" row, which holds the six headings. */
export type SlashHeadingsRow = { id: "headings"; name: "Headings"; icon: IconRoleId };

export type SlashRow = SlashBlockRow | SlashHeadingsRow;

const HEADING_ICONS = [
  "nido.block.heading.one",
  "nido.block.heading.two",
  "nido.block.heading.three",
  "nido.block.heading.four",
  "nido.block.heading.five",
  "nido.block.heading.six",
] as const satisfies IconRoleId[];

const HEADING_COMMANDS = [
  "page.heading1",
  "page.heading2",
  "page.heading3",
  "page.heading4",
  "page.heading5",
  "page.heading6",
] as const satisfies PageKeyCommand[];

/** Heading 1 to 6, behind the "Headings" row. */
export const HEADING_ROWS: SlashBlockRow[] = HEADING_COMMANDS.map((command, index) => ({
  id: `heading${index + 1}`,
  name: `Heading ${index + 1}`,
  icon: HEADING_ICONS[index]!,
  command,
  look: "heading",
  level: index + 1,
  aliases: [`h${index + 1}`],
}));

export const HEADINGS_ROW: SlashHeadingsRow = {
  id: "headings",
  name: "Headings",
  icon: "nido.block.headings",
};

/** The "Callout" row, which adds a note, or the kind typed in the filter. */
export const CALLOUT_ROW: SlashBlockRow = {
  id: "callout",
  name: "Callout",
  icon: "nido.block.callout",
  command: null,
  look: "text",
  kind: null,
};

/**
 * The menu's rows, in its groups: text and headings, the lists, the other text blocks, then Table
 * and Callout in the last group, where richer blocks go.
 */
export const SLASH_ROWS: SlashRow[][] = [
  [
    { id: "text", name: "Text", icon: "nido.block.text", command: "page.text", look: "text" },
    HEADINGS_ROW,
  ],
  [
    {
      id: "bulletedList",
      name: "Bulleted list",
      icon: "nido.block.bulleted-list",
      command: "page.bulletedList",
      look: "list",
    },
    {
      id: "numberedList",
      name: "Numbered list",
      icon: "nido.block.numbered-list",
      command: "page.numberedList",
      look: "list",
    },
    { id: "toDo", name: "To-do", icon: "nido.block.to-do", command: "page.toDo", look: "list" },
  ],
  [
    { id: "quote", name: "Quote", icon: "nido.block.quote", command: "page.quote", look: "quote" },
    {
      id: "codeBlock",
      name: "Code block",
      icon: "nido.block.code-block",
      command: "page.codeBlock",
      look: "code",
    },
    { id: "divider", name: "Divider", icon: "nido.block.divider", command: null, look: "divider" },
  ],
  [
    { id: "table", name: "Table", icon: "nido.block.table", command: null, look: "text" },
    CALLOUT_ROW,
  ],
];

/**
 * The menu's groups where the cursor is: inside a callout, without "Callout", where the new one
 * would sit inside it.
 */
export const slashGroups = (inCallout: boolean): SlashRow[][] =>
  inCallout ? SLASH_ROWS.map((group) => group.filter((row) => row !== CALLOUT_ROW)) : SLASH_ROWS;

/** The block-type list turns every block into a callout but code, whose lines would end up as text. */
const STAYS_OUT_OF_CALLOUT = "codeBlock";

/**
 * The phone bar's block-type list for a block of type `current`: every group but the "/" menu's
 * last, whose Table makes a new block, then "Callout" in a group of its own where the block can
 * turn into one, any block but code, but not inside a callout (`inCallout`).
 */
export function blockTypeGroups(current: SlashBlockRow, inCallout: boolean): SlashRow[][] {
  const groups = SLASH_ROWS.slice(0, -1);
  return current.id !== STAYS_OUT_OF_CALLOUT && !inCallout ? [...groups, [CALLOUT_ROW]] : groups;
}

/** Every row that makes a block, in the menu's order, the headings where their row is. */
const BLOCK_ROWS: SlashBlockRow[] = SLASH_ROWS.flat().flatMap((row) =>
  "command" in row ? [row] : HEADING_ROWS,
);

const wordsOf = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * The rows `query` finds, in the menu's order, each heading directly: every word typed starts a
 * word of the row's name, or the whole of it starts one of its other names, so "li" finds the two
 * lists, "heading 5" and "h3" a heading. The row name takes priority over a kind:
 * "ca" matches Callout (a Note), "cau" selects Caution and "callout w" selects Warning. Inside a
 * callout (`inCallout`) "Callout" isn't there. Empty where nothing matches.
 */
export function slashMatches(query: string, inCallout = false): SlashBlockRow[] {
  const rows = inCallout ? BLOCK_ROWS.filter((row) => row !== CALLOUT_ROW) : BLOCK_ROWS;
  const typed = wordsOf(query);
  if (typed.length === 0) return rows;
  const whole = typed.join(" ");
  return rows.flatMap((row) => {
    const words = wordsOf(row.name);
    if (
      typed.every((word) => words.some((own) => own.startsWith(word))) ||
      (row.aliases ?? []).some((alias) => alias.startsWith(whole))
    ) {
      return [row];
    }
    if (row !== CALLOUT_ROW) return [];
    // The kind typed alone, or after the start of the row's name.
    const [first = "", second = ""] = typed;
    const named = typed.length === 2 && words.some((own) => own.startsWith(first));
    const typedKind = named ? second : whole;
    const kind = CALLOUT_KINDS.find((each) => each.kind.startsWith(typedKind));
    return kind ? [{ ...row, kind: kind.kind }] : [];
  });
}
