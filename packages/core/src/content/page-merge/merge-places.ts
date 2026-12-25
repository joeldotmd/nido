/**
 * Maps start blocks to the current document. A list or quote is where its children are now. A
 * block inside a piece that's compared whole keeps its place inside that piece.
 */

import type { PageBlock } from "../content-contract.js";
import type { StartDocument } from "../page-edit/start-document.js";
import type { PageLineUp, StartPieceResult } from "./line-up.js";

const CONTAINERS = new Set(["list", "quote"]);
/** Blocks whose own piece is only their first text; their blocks are pieces of their own. */
const OWN_BLOCKS = new Set(["list-item", "callout", "colon-fence"]);

export function parentKeyOf(key: string): string | null {
  const at = key.lastIndexOf(".");
  return at < 0 ? null : key.slice(0, at);
}

export function indexOf(key: string): number {
  return Number(key.slice(key.lastIndexOf(".") + 1).replace(/^b/u, ""));
}

/** The pieces' blocks: the one at each piece's start that isn't a list or quote. */
function blocksAtPieces(document: StartDocument): Map<number, PageBlock> {
  const at = new Map<number, PageBlock>();
  for (const block of document.byKey.values()) {
    if (!CONTAINERS.has(block.data.type)) {
      const known = at.get(block.range.start);
      // A piece's block is the outermost one starting there.
      if (known === undefined || block.key.length < known.key.length)
        at.set(block.range.start, block);
    }
  }
  return at;
}

export class MergePlaces {
  private readonly startPiece = new Map<string, number>();
  private readonly currentBlocks: (PageBlock | undefined)[];

  constructor(
    readonly start: StartDocument,
    readonly current: StartDocument,
    readonly lineUp: PageLineUp,
  ) {
    const startAt = blocksAtPieces(start);
    lineUp.start.forEach((piece, index) => {
      const block = startAt.get(piece.range.start);
      if (block !== undefined) this.startPiece.set(block.key, index);
    });
    const currentAt = blocksAtPieces(current);
    this.currentBlocks = lineUp.current.map((piece) => currentAt.get(piece.range.start));
  }

  /** Whether a start piece was in a list, or its current piece `now` is in one. */
  isInList(block: PageBlock, now: number): boolean {
    const piece = this.startPiece.get(block.key);
    const was = piece === undefined ? null : this.lineUp.start[piece]!;
    return (
      was?.containers.includes("list") === true ||
      this.lineUp.current[now]!.containers.includes("list")
    );
  }

  /** The current block of a current piece. */
  currentBlockOf(piece: number): PageBlock | undefined {
    return this.currentBlocks[piece];
  }

  /** What happened to a start block that's a piece; undefined for a list, quote or inner block. */
  resultOf(block: PageBlock): StartPieceResult | undefined {
    const piece = this.startPiece.get(block.key);
    return piece === undefined ? undefined : this.lineUp.results[piece];
  }

  /** The start piece a block is, or the whole piece it sits inside; null in a list or quote only. */
  private enclosingPiece(block: PageBlock): PageBlock | null {
    for (let key: string | null = block.key; key !== null; key = parentKeyOf(key)) {
      const outer = this.start.byKey.get(key)!;
      if (this.startPiece.has(key)) return outer;
    }
    return null;
  }

  /** Whether a block isn't a piece but sits inside one that's compared whole. */
  private isInsidePiece(block: PageBlock): boolean {
    const piece = this.enclosingPiece(block);
    return piece !== null && piece !== block && !OWN_BLOCKS.has(piece.data.type);
  }

  /** Where a start block is now, or null when it isn't there or isn't certain. */
  map(key: string): PageBlock | null {
    const block = this.start.byKey.get(key);
    if (block === undefined) return null;
    if (this.isInsidePiece(block)) {
      const piece = this.enclosingPiece(block)!;
      const now = this.map(piece.key);
      return now === null
        ? null
        : (this.current.byKey.get(now.key + key.slice(piece.key.length)) ?? null);
    }
    const result = this.resultOf(block);
    if (result !== undefined) {
      if (result.status !== "unchanged" && result.status !== "changed-outside") return null;
      return this.currentBlockOf(result.current) ?? null;
    }
    // A list or quote is where its children that kept their place are.
    for (const child of block.children) {
      if (!this.isIntact(child)) continue;
      const now = this.map(child.key);
      const parent = now === null ? null : parentKeyOf(now.key);
      if (parent !== null) return this.current.byKey.get(parent) ?? null;
    }
    return null;
  }

  /** Where a parent is now: the Page's top for null, else the mapped block. */
  mapParent(key: string | null): { key: string | null } | null {
    if (key === null) return { key: null };
    const now = this.map(key);
    return now === null ? null : { key: now.key };
  }

  /**
   * A block and everything inside it are unchanged and in the same place, or, with `moved`, maybe
   * moved elsewhere.
   */
  isIntact(block: PageBlock, moved: "moved-too" | "in-place" = "in-place"): boolean {
    if (this.isInsidePiece(block)) return true;
    const result = this.resultOf(block);
    if (result !== undefined) {
      if (result.status !== "unchanged") return false;
      if (result.moved && moved === "in-place") return false;
      // Only list items, callouts, and named blocks have children compared separately here.
      if (!OWN_BLOCKS.has(block.data.type)) return true;
    }
    return block.children.every((child) => this.isIntact(child, moved));
  }

  /** Whether a mapped block holds as many blocks as the start one, so nothing came in outside. */
  holdsSame(block: PageBlock, now: PageBlock): boolean {
    const count = (outer: PageBlock): number =>
      outer.children.reduce((sum, child) => sum + 1 + count(child), 0);
    return count(block) === count(now);
  }

  childrenOf(document: StartDocument, key: string | null): PageBlock[] {
    return key === null ? document.blocks : (document.byKey.get(key)?.children ?? []);
  }

  /** The current top-level block holding a current block. */
  topOf(block: PageBlock): PageBlock {
    return this.current.blocks[indexOf(block.key.split(".")[0]!)]!;
  }
}
