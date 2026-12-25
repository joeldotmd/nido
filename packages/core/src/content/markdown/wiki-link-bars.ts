/**
 * Table rows split before links are parsed. Temporarily mask unescaped bars in single-line wiki
 * links without shifting offsets.
 */

/** The stand-in: one UTF-16 unit, so every offset stays the same. Private use, never in a file. */
export const WIKI_LINK_BAR = "";
export const WIKI_LINK_BAR_CODE = 0xe000;

const WIKI_LINK = /\[\[[^[\]\r\n]*\]\]/gu;
const UNESCAPED_BAR = /(\\*)\|/gu;

/**
 * Both sides need visible text. Backticks may start a code span that consumes a bracket before
 * link parsing.
 */
function isLabeledLink(link: string): boolean {
  const inside = link.slice(2, -2);
  if (inside.includes("`")) return false;
  const bar = inside.indexOf("|");
  if (bar === -1) return false;
  const target = inside.slice(0, bar).replace(/\\$/u, "");
  return target.trim() !== "" && inside.slice(bar + 1).trim() !== "";
}

/**
 * Masks only links with a label, so brackets that make no link still split cells. Text that
 * already holds the stand-in is returned as it is, so putting the bars back can't change it.
 */
export function maskWikiLinkBars(text: string): string {
  if (!text.includes("[[") || text.includes(WIKI_LINK_BAR)) return text;
  return text.replace(WIKI_LINK, (link) =>
    isLabeledLink(link)
      ? link.replace(UNESCAPED_BAR, (bar, slashes: string) =>
          slashes.length % 2 === 0 ? `${slashes}${WIKI_LINK_BAR}` : bar,
        )
      : link,
  );
}

/** Turns the stand-ins in every string of a parsed tree back into `|`, in place. */
export function unmaskWikiLinkBars(tree: object): void {
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === "string") {
      if (value.includes(WIKI_LINK_BAR))
        Reflect.set(tree, key, value.replaceAll(WIKI_LINK_BAR, "|"));
    } else if (typeof value === "object" && value !== null) {
      unmaskWikiLinkBars(value);
    }
  }
}
