/**
 * Expected ranges use the source text they cover. Add offsets when the same text occurs more than
 * once.
 */
import type { ParsedBlock, ParsedBlockType, ParsedInline } from "./markdown-parser.js";

export type ExpectedInline = {
  type: ParsedInline["type"];
  /** The source the inline's range covers. */
  text: string;
  value?: string;
  href?: string;
  title?: string | null;
  target?: string;
  label?: string | null;
  /** The source the target range covers, or null when the link has none. */
  targetText?: string | null;
  children?: ExpectedInline[];
};

export type ExpectedBlock = {
  type: ParsedBlockType;
  /** The source the block's range covers. */
  text: string;
  start?: number;
  /** The source the content range covers. */
  content?: string;
  id?: string | null;
  attributes?: ParsedBlock["attributes"];
  inline?: ExpectedInline[];
  value?: string;
  children?: ExpectedBlock[];
  issue?: "malformed-fence" | null;
};

export type ParserContractCase = {
  name: string;
  source: string;
  bodyStart?: number;
  blocks: ExpectedBlock[];
};

const ID_A = "019a4b2e-0000-7000-8000-0000000000a1";
const ID_B = "019a4b2e-0000-7000-8000-0000000000a2";

const FRONTMATTER = "---\nnido:\n  id: 019a4b2e-0000-7000-8000-000000000001\nnote: |\n  ```\n---\n";

const COLLECTION = [
  "::::{nido} collection",
  ":view: table",
  "",
  ":::{note} Inside",
  "Nested **body**.",
  ":::",
  "",
  "After the inner fence.",
  "::::",
].join("\n");

/** From the lab's `test-page.md`: option lines, then YAML options with an ID comment above. */
const LAB_FENCES = [
  ":::{nido} collection",
  ":id: 019a4b2e-0000-7000-8000-0000000000b1",
  ":view: table",
  ":::",
  "",
  `<!-- nido:block-id=${ID_B} -->`,
  "::::{nido} collection",
  "---",
  "id: 019a4b2e-0000-7000-8000-0000000000b2",
  "view: table",
  "---",
  "",
  "## Active projects",
  "",
  "Projects with **active** status, newest first.",
  "::::",
].join("\n");

export const parserContractCases: ParserContractCase[] = [
  {
    name: "frontmatter: offsets count from the start of the file, and the frontmatter is skipped",
    source: `${FRONTMATTER}# Title\n`,
    bodyStart: FRONTMATTER.length,
    blocks: [
      {
        type: "heading",
        text: "# Title",
        start: FRONTMATTER.length,
        content: "Title",
        attributes: { depth: 1 },
      },
    ],
  },
  {
    name: "CRLF: ranges include the carriage returns",
    source: "# One\r\n\r\nFirst line\r\nsecond line\r\n\r\n```ts\r\ncode\r\n```\r\n",
    blocks: [
      { type: "heading", text: "# One", content: "One" },
      {
        type: "paragraph",
        text: "First line\r\nsecond line",
        inline: [{ type: "text", text: "First line\r\nsecond line" }],
      },
      { type: "code", text: "```ts\r\ncode\r\n```", content: "code", attributes: { lang: "ts" } },
    ],
  },
  {
    name: "tabs: a tab-indented nested list keeps its tabs in the range",
    source: "- one\n\t- two\n",
    blocks: [
      {
        type: "list",
        text: "- one\n\t- two",
        children: [
          {
            type: "list-item",
            text: "- one\n\t- two",
            children: [
              { type: "paragraph", text: "one" },
              { type: "list", text: "- two", children: [{ type: "list-item", text: "- two" }] },
            ],
          },
        ],
      },
    ],
  },
  {
    name: "emoji and CJK: offsets are UTF-16 units, so a surrogate pair counts twice",
    source: "😀 漢字\n\n## 見出し 🎉\n",
    blocks: [
      { type: "paragraph", text: "😀 漢字", start: 0 },
      { type: "heading", text: "## 見出し 🎉", start: 7, content: "見出し 🎉" },
    ],
  },
  {
    name: "nested lists, a task list and an ordered list",
    source: "- First\n  - Nested\n- [x] Done\n\n3. Third\n",
    blocks: [
      {
        type: "list",
        text: "- First\n  - Nested\n- [x] Done",
        attributes: { ordered: false },
        children: [
          {
            type: "list-item",
            text: "- First\n  - Nested",
            content: "First\n  - Nested",
            children: [
              { type: "paragraph", text: "First" },
              { type: "list", text: "- Nested" },
            ],
          },
          { type: "task-item", text: "- [x] Done", attributes: { checked: true } },
        ],
      },
      { type: "list", text: "3. Third", attributes: { ordered: true, start: 3 } },
    ],
  },
  {
    name: "nested colon fences: the inner fence uses fewer colons",
    source: `${COLLECTION}\n`,
    blocks: [
      {
        type: "colon-fence",
        text: COLLECTION,
        content:
          ":view: table\n\n:::{note} Inside\nNested **body**.\n:::\n\nAfter the inner fence.",
        attributes: { name: "nido", options: "collection", colons: 4 },
        issue: null,
        children: [
          { type: "paragraph", text: ":view: table" },
          {
            type: "colon-fence",
            text: ":::{note} Inside\nNested **body**.\n:::",
            content: "Nested **body**.",
            attributes: { name: "note", options: "Inside", colons: 3 },
            children: [{ type: "paragraph", text: "Nested **body**." }],
          },
          { type: "paragraph", text: "After the inner fence." },
        ],
      },
    ],
  },
  {
    name: "colon fences from the lab, one with YAML options and an ID comment",
    source: `${LAB_FENCES}\n`,
    blocks: [
      {
        type: "colon-fence",
        text: ":::{nido} collection\n:id: 019a4b2e-0000-7000-8000-0000000000b1\n:view: table\n:::",
        attributes: { name: "nido", options: "collection", colons: 3 },
        children: [
          {
            type: "paragraph",
            text: ":id: 019a4b2e-0000-7000-8000-0000000000b1\n:view: table",
          },
        ],
      },
      {
        type: "colon-fence",
        text: LAB_FENCES.slice(LAB_FENCES.indexOf("<!--")),
        content: LAB_FENCES.slice(LAB_FENCES.indexOf("---"), LAB_FENCES.lastIndexOf("\n")),
        id: ID_B,
        issue: null,
      },
    ],
  },
  {
    name: "an unclosed colon fence runs to the end and is marked malformed",
    source: "Before\n\n:::{nido} broken\n:view: table\nNever closed.\n",
    blocks: [
      { type: "paragraph", text: "Before" },
      {
        type: "colon-fence",
        text: ":::{nido} broken\n:view: table\nNever closed.",
        content: ":view: table\nNever closed.",
        issue: "malformed-fence",
        children: [{ type: "paragraph", text: ":view: table\nNever closed." }],
      },
    ],
  },
  {
    name: "an unclosed fence inside another ends with the outer one",
    source: "::::{outer}\n:::{inner}\nText\n::::\n\nAfter\n",
    blocks: [
      {
        type: "colon-fence",
        text: "::::{outer}\n:::{inner}\nText\n::::",
        issue: null,
        children: [{ type: "colon-fence", text: ":::{inner}\nText", issue: "malformed-fence" }],
      },
      { type: "paragraph", text: "After" },
    ],
  },
  {
    name: "colons without a {name} aren't a fence",
    source: ":::\nText\n",
    blocks: [{ type: "paragraph", text: ":::\nText" }],
  },
  {
    name: "callouts: kind and title from the first line, the body without it",
    source:
      "> [!NOTE] Heads up\n> Callouts use the GitHub alert syntax.\n> They can span lines.\n\n> [!WARNING]\n> - A list\n",
    blocks: [
      {
        type: "callout",
        text: "> [!NOTE] Heads up\n> Callouts use the GitHub alert syntax.\n> They can span lines.",
        attributes: { kind: "note" },
        inline: [{ type: "text", text: "Heads up", value: "Heads up" }],
        children: [
          {
            type: "paragraph",
            text: "Callouts use the GitHub alert syntax.\n> They can span lines.",
            inline: [
              {
                type: "text",
                text: "Callouts use the GitHub alert syntax.\n> They can span lines.",
                value: "Callouts use the GitHub alert syntax.\nThey can span lines.",
              },
            ],
          },
        ],
      },
      {
        type: "callout",
        text: "> [!WARNING]\n> - A list",
        attributes: { kind: "warning" },
        inline: [],
        children: [{ type: "list", text: "- A list" }],
      },
    ],
  },
  {
    name: "a callout's title keeps its inline markup, and a break at its end is dropped",
    source:
      "> [!TIP] **Bold** title\n> Body\n\n> [!NOTE] *x*\n> after\n\n> [!NOTE] Title  \n> after\n",
    blocks: [
      {
        type: "callout",
        text: "> [!TIP] **Bold** title\n> Body",
        inline: [
          { type: "strong", text: "**Bold**", children: [{ type: "text", text: "Bold" }] },
          { type: "text", text: " title", value: " title" },
        ],
        children: [{ type: "paragraph", text: "Body", inline: [{ type: "text", text: "Body" }] }],
      },
      {
        type: "callout",
        text: "> [!NOTE] *x*\n> after",
        inline: [{ type: "emphasis", text: "*x*" }],
        children: [
          {
            type: "paragraph",
            text: "after",
            inline: [{ type: "text", text: "after", value: "after" }],
          },
        ],
      },
      {
        type: "callout",
        text: "> [!NOTE] Title  \n> after",
        inline: [{ type: "text", text: "Title", value: "Title" }],
        children: [{ type: "paragraph", text: "after", inline: [{ type: "text", text: "after" }] }],
      },
    ],
  },
  {
    name: "a folded callout's `-` isn't part of its title",
    source: "> [!faq]- Folded title\n> Body\n",
    blocks: [
      {
        type: "callout",
        text: "> [!faq]- Folded title\n> Body",
        inline: [{ type: "text", text: "Folded title" }],
        children: [{ type: "paragraph", text: "Body", inline: [{ type: "text", text: "Body" }] }],
      },
    ],
  },
  {
    name: "a `-` with text right after it is part of a callout's title",
    source: "> [!NOTE]-5 degrees\n",
    blocks: [
      {
        type: "callout",
        text: "> [!NOTE]-5 degrees",
        inline: [{ type: "text", text: "-5 degrees" }],
        children: [],
      },
    ],
  },
  {
    name: "a one-line callout at the end of a file without a final line ending",
    source: "> [!NOTE] Title",
    blocks: [
      {
        type: "callout",
        text: "> [!NOTE] Title",
        inline: [{ type: "text", text: "Title" }],
        children: [],
      },
    ],
  },
  {
    name: "markup that crosses a callout's title line goes to the body",
    source: "> [!NOTE] Title *a\n> b*\n",
    blocks: [
      {
        type: "callout",
        text: "> [!NOTE] Title *a\n> b*",
        inline: [{ type: "text", text: "Title ", value: "Title " }],
        children: [
          { type: "paragraph", text: "*a\n> b*", inline: [{ type: "emphasis", text: "*a\n> b*" }] },
        ],
      },
    ],
  },
  {
    name: "a callout inside a quote",
    source: "> > [!TIP] Nested\n> > Body\n",
    blocks: [
      {
        type: "quote",
        text: "> > [!TIP] Nested\n> > Body",
        children: [
          {
            type: "callout",
            text: "> [!TIP] Nested\n> > Body",
            inline: [{ type: "text", text: "Nested" }],
            children: [{ type: "paragraph", text: "Body", content: "Body" }],
          },
        ],
      },
    ],
  },
  {
    name: "a plain quote",
    source: "> Quoted\n",
    blocks: [{ type: "quote", text: "> Quoted", content: "Quoted" }],
  },
  {
    name: "wiki links with and without labels, but not inside code",
    source: "See [[planning/tasks.md|Tasks]] and [[notes]], not `[[code]]`.\n",
    blocks: [
      {
        type: "paragraph",
        text: "See [[planning/tasks.md|Tasks]] and [[notes]], not `[[code]]`.",
        inline: [
          { type: "text", text: "See " },
          {
            type: "wiki-link",
            text: "[[planning/tasks.md|Tasks]]",
            target: "planning/tasks.md",
            label: "Tasks",
            targetText: "planning/tasks.md",
          },
          { type: "text", text: " and " },
          {
            type: "wiki-link",
            text: "[[notes]]",
            target: "notes",
            label: null,
            targetText: "notes",
          },
          { type: "text", text: ", not " },
          { type: "code", text: "`[[code]]`", value: "[[code]]" },
          { type: "text", text: "." },
        ],
      },
    ],
  },
  {
    name: "a wiki link in a table cell, with its bar escaped",
    source: "| Page |\n| --- |\n| [[projects/notes\\|Notes]] |\n",
    blocks: [
      {
        type: "table",
        text: "| Page |\n| --- |\n| [[projects/notes\\|Notes]] |",
        children: [
          { type: "table-row", text: "| Page |" },
          {
            type: "table-row",
            text: "| [[projects/notes\\|Notes]] |",
            children: [
              {
                type: "table-cell",
                text: "| [[projects/notes\\|Notes]] |",
                inline: [
                  {
                    type: "wiki-link",
                    text: "[[projects/notes\\|Notes]]",
                    target: "projects/notes",
                    label: "Notes",
                    targetText: "projects/notes",
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  {
    name: "a link with a nido:<id> title",
    source: `[Plan](../plan.md "nido:${ID_A}")\n`,
    blocks: [
      {
        type: "paragraph",
        text: `[Plan](../plan.md "nido:${ID_A}")`,
        inline: [
          {
            type: "link",
            text: `[Plan](../plan.md "nido:${ID_A}")`,
            href: "../plan.md",
            title: `nido:${ID_A}`,
            targetText: "../plan.md",
            children: [{ type: "text", text: "Plan" }],
          },
        ],
      },
    ],
  },
  {
    name: "where each link's target is written",
    source:
      "[[ a b#Part \\| x]] [A](<my notes.md> 'T') ![I](img%20one.png) [S](x\\(1\\).md#h) <https://x.org> [E]()\n",
    blocks: [
      {
        type: "paragraph",
        text: "[[ a b#Part \\| x]] [A](<my notes.md> 'T') ![I](img%20one.png) [S](x\\(1\\).md#h) <https://x.org> [E]()",
        inline: [
          { type: "wiki-link", text: "[[ a b#Part \\| x]]", targetText: " a b#Part " },
          { type: "text", text: " " },
          {
            type: "link",
            text: "[A](<my notes.md> 'T')",
            href: "my notes.md",
            targetText: "my notes.md",
          },
          { type: "text", text: " " },
          { type: "image", text: "![I](img%20one.png)", targetText: "img%20one.png" },
          { type: "text", text: " " },
          {
            type: "link",
            text: "[S](x\\(1\\).md#h)",
            href: "x(1).md#h",
            targetText: "x\\(1\\).md#h",
          },
          { type: "text", text: " " },
          { type: "link", text: "<https://x.org>", targetText: null },
          { type: "text", text: " " },
          { type: "link", text: "[E]()", href: "", targetText: null },
        ],
      },
    ],
  },
  {
    name: "a bare URL and email after a `[` that never closes are links with their own ranges",
    source: "[see https://example.com and mail me@example.org]\n",
    blocks: [
      {
        type: "paragraph",
        text: "[see https://example.com and mail me@example.org]",
        inline: [
          { type: "text", text: "[see " },
          {
            type: "link",
            text: "https://example.com",
            href: "https://example.com",
            targetText: null,
            children: [{ type: "text", text: "https://example.com" }],
          },
          { type: "text", text: " and mail " },
          { type: "link", text: "me@example.org", href: "mailto:me@example.org" },
          { type: "text", text: "]" },
        ],
      },
    ],
  },
  {
    name: "bare URLs after an unclosed `[` in a quote keep their ranges across lines and references",
    source: "> [a *b* www.example.com/x)\n> c &amp; https://x.org/a?b=1\n",
    blocks: [
      {
        type: "quote",
        text: "> [a *b* www.example.com/x)\n> c &amp; https://x.org/a?b=1",
        children: [
          {
            type: "paragraph",
            text: "[a *b* www.example.com/x)\n> c &amp; https://x.org/a?b=1",
            inline: [
              { type: "text", text: "[a " },
              { type: "emphasis", text: "*b*" },
              { type: "text", text: " " },
              { type: "link", text: "www.example.com/x", href: "http://www.example.com/x" },
              { type: "text", text: ")\n> c &amp; " },
              { type: "link", text: "https://x.org/a?b=1", href: "https://x.org/a?b=1" },
            ],
          },
        ],
      },
    ],
  },
  {
    name: "a bare URL with a backslash in it stays text, as the escape says",
    source: "a https\\://example.com, (www\\.example.com) and https://x.org\n\n[b http\\://x.org\n",
    blocks: [
      {
        type: "paragraph",
        text: "a https\\://example.com, (www\\.example.com) and https://x.org",
        inline: [
          {
            type: "text",
            text: "a https\\://example.com, (www\\.example.com) and ",
            value: "a https://example.com, (www.example.com) and ",
          },
          { type: "link", text: "https://x.org", href: "https://x.org" },
        ],
      },
      {
        type: "paragraph",
        text: "[b http\\://x.org",
        inline: [{ type: "text", text: "[b http\\://x.org", value: "[b http://x.org" }],
      },
    ],
  },
  {
    name: "an ID comment right above a heading attaches to it",
    source: `<!-- nido:block-id=${ID_A} -->\n# Title\n\n<!-- nido:block-id=${ID_B} -->\n\nNot attached\n`,
    blocks: [
      {
        type: "heading",
        text: `<!-- nido:block-id=${ID_A} -->\n# Title`,
        content: "Title",
        id: ID_A,
      },
      { type: "html", text: `<!-- nido:block-id=${ID_B} -->`, id: null },
      { type: "paragraph", text: "Not attached", id: null },
    ],
  },
  {
    name: "an ID comment above a list item attaches to that item",
    source: `- One\n  <!-- nido:block-id=${ID_A} -->\n- Two\n`,
    blocks: [
      {
        type: "list",
        text: `- One\n  <!-- nido:block-id=${ID_A} -->\n- Two`,
        id: null,
        children: [
          {
            type: "list-item",
            text: "- One",
            id: null,
            children: [{ type: "paragraph", text: "One" }],
          },
          {
            type: "list-item",
            text: `<!-- nido:block-id=${ID_A} -->\n- Two`,
            content: "Two",
            id: ID_A,
          },
        ],
      },
    ],
  },
  {
    name: "a comment with an ID that isn't a UUIDv7 stays HTML",
    source: "<!-- nido:block-id=not-an-id -->\nText\n",
    blocks: [
      { type: "html", text: "<!-- nido:block-id=not-an-id -->" },
      { type: "paragraph", text: "Text", id: null },
    ],
  },
  {
    // The lab saw `mdast-util-to-markdown` write a trailing space as `&#x20;`; the reader's range
    // is what is locked here.
    name: "a trailing space is in the paragraph's range but not its content",
    source: "Ends with a space \n\nNext\n",
    blocks: [
      {
        type: "paragraph",
        text: "Ends with a space ",
        content: "Ends with a space",
        inline: [{ type: "text", text: "Ends with a space" }],
      },
      { type: "paragraph", text: "Next" },
    ],
  },
  {
    name: "tables: a row per line, with each cell's alignment; a cell starts at its left pipe",
    source: "| Kit | License |\n| --- | ------: |\n| Tiptap | MIT |\n",
    blocks: [
      {
        type: "table",
        text: "| Kit | License |\n| --- | ------: |\n| Tiptap | MIT |",
        children: [
          {
            type: "table-row",
            text: "| Kit | License |",
            children: [
              { type: "table-cell", text: "| Kit ", content: "Kit", attributes: {} },
              {
                type: "table-cell",
                text: "| License |",
                content: "License",
                attributes: { align: "right" },
              },
            ],
          },
          {
            type: "table-row",
            text: "| Tiptap | MIT |",
            children: [
              { type: "table-cell", text: "| Tiptap " },
              { type: "table-cell", text: "| MIT |" },
            ],
          },
        ],
      },
    ],
  },
  {
    name: "code fences: closed inside a quote, unclosed with a shorter run, and indented code",
    source: "> ```js\n> x\n> ```\n\n    ```\n    indented\n\n````\ny\n```\n",
    blocks: [
      {
        type: "quote",
        text: "> ```js\n> x\n> ```",
        children: [{ type: "code", text: "```js\n> x\n> ```", content: "> x", value: "x" }],
      },
      {
        type: "code",
        text: "    ```\n    indented",
        content: "    ```\n    indented",
        value: "```\nindented",
      },
      { type: "code", text: "````\ny\n```", content: "y\n```" },
    ],
  },
  {
    name: "code, HTML, a thematic break, a footnote and a definition",
    source:
      "```ts\nconst a = 1;\n```\n\n<div>\n  raw\n</div>\n\n---\n\n[^1]: A footnote.\n\n[ref]: https://example.com\n",
    blocks: [
      {
        type: "code",
        text: "```ts\nconst a = 1;\n```",
        content: "const a = 1;",
        value: "const a = 1;",
      },
      { type: "html", text: "<div>\n  raw\n</div>" },
      { type: "thematic-break", text: "---" },
      {
        type: "footnote-definition",
        text: "[^1]: A footnote.",
        content: "A footnote.",
        attributes: { label: "1" },
      },
      { type: "unknown", text: "[ref]: https://example.com" },
    ],
  },
];
