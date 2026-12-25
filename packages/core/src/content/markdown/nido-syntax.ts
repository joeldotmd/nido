import type { BlockContent, Literal, Parent } from "mdast";
import type { CompileContext, Extension as FromMarkdownExtension } from "mdast-util-from-markdown";
import type { Extension, Token } from "micromark-util-types";
import { colonFence } from "./colon-fence-syntax.js";
import { wikiLink } from "./wiki-link-syntax.js";
import { wikiTable } from "./wiki-table-syntax.js";
import type { WikiTableLine } from "./wiki-table.js";

/** `:::{name} options`, with its body parsed as Markdown. */
export interface ColonFence extends Parent {
  type: "colonFence";
  name: string;
  options: string;
  colons: number;
  /** False when the closing line is missing and the fence ran to the end of what contains it. */
  closed: boolean;
  children: BlockContent[];
}

export interface WikiLink extends Literal {
  type: "wikiLink";
  /** The target as written. */
  value: string;
  label: string | null;
  /** The target's offsets in the source. */
  targetRange: { start: number; end: number };
}

/** A table in an old wiki's syntax, as its lines (`wiki-table-syntax.ts`). */
export interface WikiTable extends Literal {
  type: "wikiTable";
  value: "";
  lines: WikiTableLine[];
}

/** Where a link's or image's destination is written, without its `<>`. */
type DestinationData = { targetRange?: { start: number; end: number } };

declare module "mdast" {
  interface RootContentMap {
    colonFence: ColonFence;
    wikiLink: WikiLink;
    wikiTable: WikiTable;
  }
  interface BlockContentMap {
    colonFence: ColonFence;
    wikiTable: WikiTable;
  }
  interface PhrasingContentMap {
    wikiLink: WikiLink;
  }
  interface LinkData extends DestinationData {}
  interface ImageData extends DestinationData {}
}

/** Nido's Markdown syntax for micromark: colon fences, wiki links and old wiki tables. */
export function nidoSyntax(): Extension {
  // Keyed by the character each construct starts with: `:`, `{` and `[`.
  return { flow: { 58: colonFence, 123: wikiTable }, text: { 91: wikiLink } };
}

type NidoNode = ColonFence | WikiLink | WikiTable;

function isNode<Type extends NidoNode["type"]>(
  node: { type: string } | undefined,
  type: Type,
): node is Extract<NidoNode, { type: Type }> {
  return node?.type === type;
}

function current<Type extends NidoNode["type"]>(
  context: CompileContext,
  type: Type,
): Extract<NidoNode, { type: Type }> {
  const node = context.stack[context.stack.length - 1];
  if (!isNode(node, type)) throw new Error(`Expected a ${type} node, found ${node?.type}`);
  return node;
}

/**
 * Turns the tokens from `nidoSyntax` into `colonFence` and `wikiLink` nodes, and notes where each
 * link's and image's destination is written.
 */
export function nidoSyntaxFromMarkdown(): FromMarkdownExtension {
  return {
    enter: {
      colonFence(token: Token) {
        this.enter(
          { type: "colonFence", name: "", options: "", colons: 0, closed: false, children: [] },
          token,
        );
      },
      wikiLink(token: Token) {
        this.enter(
          { type: "wikiLink", value: "", label: null, targetRange: { start: 0, end: 0 } },
          token,
        );
      },
      wikiTable(token: Token) {
        this.enter({ type: "wikiTable", value: "", lines: [] }, token);
      },
    },
    exit: {
      colonFenceOpenSequence(token: Token) {
        current(this, "colonFence").colons = this.sliceSerialize(token).length;
      },
      colonFenceName(token: Token) {
        current(this, "colonFence").name = this.sliceSerialize(token);
      },
      colonFenceOptions(token: Token) {
        current(this, "colonFence").options = this.sliceSerialize(token).trim();
      },
      colonFenceClose() {
        current(this, "colonFence").closed = true;
      },
      colonFence(token: Token) {
        this.exit(token);
      },
      wikiLinkTarget(token: Token) {
        const node = current(this, "wikiLink");
        node.value = this.sliceSerialize(token);
        node.targetRange = { start: token.start.offset, end: token.end.offset };
      },
      wikiLinkLabel(token: Token) {
        current(this, "wikiLink").label = this.sliceSerialize(token);
      },
      wikiLink(token: Token) {
        this.exit(token);
      },
      wikiTableLine(token: Token) {
        current(this, "wikiTable").lines.push({
          text: this.sliceSerialize(token),
          start: token.start.offset,
        });
      },
      wikiTable(token: Token) {
        this.exit(token);
      },
      resourceDestination(token: Token) {
        const node = this.stack[this.stack.length - 1];
        if (node?.type !== "link" && node?.type !== "image") return;
        // `<a b.md>` is written with its brackets, which aren't part of the path.
        const bracketed = this.sliceSerialize(token).startsWith("<") ? 1 : 0;
        node.data = {
          ...node.data,
          targetRange: { start: token.start.offset + bracketed, end: token.end.offset - bracketed },
        };
      },
    },
  };
}
