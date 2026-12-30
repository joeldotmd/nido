import { defaultRemarkPlugins, parseMarkdownIntoBlocks, type StreamdownProps } from "streamdown";

/** The root of the HTML tree for one Markdown block. */
type HtmlTree = { type: string; children: unknown[] };
type Kept = { blocks?: string[]; tree?: HtmlTree };
type Parser = (text: string, file: unknown) => unknown;

/**
 * At this character limit, the cached text and formatted trees used about 4 MB in measurements.
 */
export const KEPT_CHARACTERS = 400_000;
/** Limit each entry to one eighth of the cache so one long text can’t fill it. */
const LONGEST = KEPT_CHARACTERS / 8;

const kept = new Map<string, Kept>();
let characters = 0;

function find(text: string): Kept | undefined {
  const found = kept.get(text);
  if (found) {
    // Reinsert on access so the least recently used entry stays first.
    kept.delete(text);
    kept.set(text, found);
  }
  return found;
}

function keep(text: string, more: Kept): void {
  if (text.length > LONGEST) return;
  const found = find(text);
  if (found) {
    Object.assign(found, more);
    return;
  }
  kept.set(text, more);
  characters += text.length;
  for (const oldest of kept.keys()) {
    if (characters <= KEPT_CHARACTERS) break;
    kept.delete(oldest);
    characters -= oldest.length;
  }
}

/** Reuse the block boundaries while the reply is cached. */
export function keptBlocks(text: string): string[] {
  const found = find(text)?.blocks;
  if (found) return found;
  const blocks = parseMarkdownIntoBlocks(text);
  keep(text, { blocks });
  return blocks;
}

/** On a cache hit, pass an empty tree through the plugins. `keepTree` restores the result. */
function skipKept(this: { parser?: Parser }) {
  const parse = this.parser;
  if (!parse) throw new Error("streamdown no longer sets its Markdown parser first.");
  this.parser = (text, file) =>
    find(text)?.tree ? { type: "root", children: [] } : parse(text, file);
}

/** Run last so the cached tree includes every transformation. */
function keepTree() {
  return (tree: HtmlTree, file: unknown) => {
    const text = String(file);
    const found = find(text)?.tree;
    if (found) return found;
    keep(text, { tree });
    return tree;
  };
}

type RemarkPlugins = NonNullable<StreamdownProps["remarkPlugins"]>;
type RehypePlugins = NonNullable<StreamdownProps["rehypePlugins"]>;

export const keptRemarkPlugins: RemarkPlugins = [
  ...Object.values(defaultRemarkPlugins),
  skipKept as RemarkPlugins[number],
];

/** Append the cache step after all HTML plugins. */
export const keepingTrees = (plugins: RehypePlugins): RehypePlugins => [
  ...plugins,
  keepTree as RehypePlugins[number],
];

/**
 * Footnotes and HTML IDs can depend on other blocks, so the text of one block alone
 * can’t identify the correct HTML.
 */
export const canKeep = (text: string): boolean => !/\[\^|\bid\s*=|user-content-/i.test(text);

/** How much text is kept, for tests. */
export const keptCharacters = (): number => characters;

/** Forgets every reply, for tests. */
export function resetKeptReplies(): void {
  kept.clear();
  characters = 0;
}
