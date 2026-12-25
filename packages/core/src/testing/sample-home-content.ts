// Texts for the sample Home's Pages and files. Kept apart from the builder so the layout stays
// readable.

/** A Page using every Markdown feature the reader handles. `healthId` is the linked Page's ID. */
export function syntaxTourBody(healthId: string): string {
  return `A paragraph with **bold**, _italic_ and \`code\`.

## Goals

- See [the health Page](../../areas/health "nido:${healthId}").
- See [[health]] and the ambiguous [[notes]].
- Jump to [the goals](#goals).

:::{note}
A colon fence.
:::

:::{recipe} Pancakes
A colon fence with a name that isn't a callout kind.
:::

<details><summary>Raw HTML</summary>Hidden text.</details>

> [!NOTE]
> A callout.

\`\`\`ts
const answer = 42;
\`\`\`
`;
}

const BLOCKS = [
  (n: number) => `## Section ${n}`,
  (n: number) => `Paragraph ${n} with **bold**, _italic_ and a [link](#section-${n}).`,
  (n: number) => `- Item ${n}\n- Item ${n} again`,
  (n: number) => `\`\`\`ts\nconst value${n} = ${n};\n\`\`\``,
  (n: number) => `> Quote ${n}`,
];

/** A Page body of `count` blocks, mixing headings, paragraphs, lists, code and quotes. */
export function largePageBody(count: number): string {
  return Array.from({ length: count }, (_, n) => BLOCKS[n % BLOCKS.length]!(n)).join("\n\n");
}

export const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">
  <script>alert("unsafe")</script>
  <rect width="32" height="32" fill="teal"/>
</svg>
`;

export const SAMPLE_HTML = `<!doctype html>
<html><head><title>Sample</title></head><body><h1>Sample</h1><script>alert("unsafe")</script></body></html>
`;

export const SAMPLE_CSV = "name,count\napples,3\npears,5\n";

// Invalid on purpose: the catalog reports it as invalid Page metadata.
export const BROKEN_PAGE = `---
nido:
  schema: nido.page.v1
  id: not-a-uuid
---
`;
