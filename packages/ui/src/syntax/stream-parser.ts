// Runs CodeMirror's older, line-by-line modes (`@codemirror/legacy-modes`) the way
// `StreamLanguage` in `@codemirror/language` 6.13.1 does (MIT), without the editor runtime that
// `StreamLanguage` needs. Token names resolve to the same highlight tags, so code colors the
// same as in the editor.
import {
  NodeSet,
  NodeType,
  Parser,
  Tree,
  type Input,
  type PartialParse,
  type TreeFragment,
} from "@lezer/common";
import { styleTags, tags, type Tag } from "@lezer/highlight";
import { StringStream, type StreamParser } from "@codemirror/streamparser";

/** A mode as the legacy modes export it; some add tag names of their own in `tokenTable`. */
export type StreamMode<State> = StreamParser<State> & {
  tokenTable?: Record<string, Tag | readonly Tag[]>;
};

// The older modes' own token names, as `StreamLanguage` maps them.
const legacyNames: Record<string, string> = {
  variable: "variableName",
  "variable-2": "variableName.special",
  "string-2": "string.special",
  def: "variableName.definition",
  tag: "tagName",
  attribute: "attributeName",
  type: "typeName",
  builtin: "variableName.standard",
  qualifier: "modifier",
  error: "invalid",
  header: "heading",
  property: "propertyName",
};

/** The highlight tags of a token name such as `"keyword"` or `"variableName.definition"`. */
function tagsOf(token: string, extra: Record<string, unknown>): Tag[] {
  const all: Tag[] = [];
  for (const name of token.split(" ")) {
    let found: Tag[] = [];
    for (const part of (legacyNames[name] ?? name).split(".")) {
      const value = extra[part] ?? (tags as Record<string, unknown>)[part];
      if (typeof value === "function" && found.length > 0) {
        found = found.map(value as (tag: Tag) => Tag);
      } else if (typeof value === "object" && value !== null && found.length === 0) {
        found = Array.isArray(value) ? [...(value as Tag[])] : [value as Tag];
      }
    }
    all.push(...found);
  }
  return all;
}

// `StreamLanguage` stops coloring a line after this many characters.
const MAX_LINE_LENGTH = 10_000;

/** Where a line starts, the mode's state there, and how much of the token buffer came before. */
type LineStart = { pos: number; state: unknown; buffer: number };

/** The tree of `CHUNK_LINES` finished lines, so a long block doesn't build its whole tree again. */
type Chunk = { tree: Tree; from: number; lines: number };

const CHUNK_LINES = 256;

/**
 * A Lezer parser for one older mode, so its code goes through the same `highlightTree` as Lezer
 * grammars. It keeps the state at the start of each line of its last parse, so text that only adds
 * to the old, as a streaming reply does, is parsed again from the old last line, not from the top.
 */
export class StreamModeParser<State> extends Parser {
  private nodeSet: NodeSet;
  private readonly typeIds = new Map<string, number>();
  private readonly types: NodeType[];
  private last: { text: string; lines: LineStart[]; buffer: number[]; chunks: Chunk[] } | null =
    null;

  constructor(private readonly mode: StreamMode<State>) {
    super();
    this.types = [
      NodeType.define({ id: 0, name: "Document", top: true }),
      NodeType.define({ id: 1, name: "" }),
    ];
    this.nodeSet = new NodeSet(this.types);
  }

  private typeOf(token: string): number {
    const known = this.typeIds.get(token);
    if (known !== undefined) return known;
    const found = tagsOf(token, this.mode.tokenTable ?? {});
    let id = 0;
    if (found.length > 0) {
      id = this.types.length;
      const name = token.replace(/ /g, "_");
      this.types.push(NodeType.define({ id, name, props: [styleTags({ [name]: found })] }));
      this.nodeSet = new NodeSet(this.types);
    }
    this.typeIds.set(token, id);
    return id;
  }

  /** Reads one token, as `StreamLanguage` does: a mode may return empty tokens a few times. */
  private readToken(stream: StringStream, state: State): string | null {
    stream.start = stream.pos;
    for (let i = 0; i < 10; i++) {
      const token = this.mode.token(stream, state);
      if (stream.pos > stream.start) return token;
    }
    throw new Error("Stream parser failed to advance stream.");
  }

  private copy(state: State): State {
    if (this.mode.copyState) return this.mode.copyState(state);
    if (typeof state !== "object" || state === null) return state;
    const copy: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(state)) {
      copy[key] = Array.isArray(value) ? value.slice() : value;
    }
    return copy as State;
  }

  /** Adds the tokens of one line, which starts at `lineFrom`, to `buffer`. */
  private tokenize(line: string, lineFrom: number, state: State, buffer: number[]): void {
    const stream = new StringStream(line, 4, 2);
    if (stream.eol()) this.mode.blankLine?.(state, 2);
    while (!stream.eol()) {
      const token = this.readToken(stream, state);
      const id = token ? this.typeOf(token) : 0;
      if (id !== 0) {
        const from = lineFrom + stream.start;
        const to = lineFrom + stream.pos;
        // Next to a token of the same kind: one longer token, as `StreamLanguage` merges them.
        const at = buffer.length - 4;
        if (this.mode.mergeTokens !== false && buffer[at] === id && buffer[at + 2] === from) {
          buffer[at + 2] = to;
        } else {
          buffer.push(id, from, to, 4);
        }
      }
      if (stream.start > MAX_LINE_LENGTH) break;
    }
  }

  private build(buffer: number[], start: number, length: number, topID: number): Tree {
    return Tree.build({ buffer, nodeSet: this.nodeSet, topID, start, length });
  }

  /** Several ranges, as when the code sits inside other code: tokens from the start each time. */
  private runRanges(input: Input, ranges: readonly { from: number; to: number }[]): Tree {
    const start = ranges[0]?.from ?? 0;
    const buffer: number[] = [];
    const state = this.mode.startState?.(2) ?? (true as State);
    for (const range of ranges) {
      let lineFrom = range.from;
      for (const line of input.read(range.from, range.to).split("\n")) {
        this.tokenize(line, lineFrom, state, buffer);
        lineFrom += line.length + 1;
      }
    }
    return this.build(buffer, start, (ranges.at(-1)?.to ?? start) - start, 0);
  }

  private run(input: Input, end: number): Tree {
    const text = input.read(0, end);
    let lines: LineStart[] = [];
    let buffer: number[] = [];
    let chunks: Chunk[] = [];
    let state = this.mode.startState?.(2) ?? (true as State);
    let resumeAt = 0;
    // Reuse the arrays up to the last line to avoid copying the entire block on each append.
    const last = this.last;
    if (last !== null && last.lines.length > 0 && text.startsWith(last.text)) {
      const from = last.lines.pop() as LineStart;
      ({ lines, buffer, chunks } = last);
      buffer.length = from.buffer;
      while ((chunks.at(-1)?.lines ?? 0) > lines.length) chunks.pop();
      state = this.copy(from.state as State);
      resumeAt = from.pos;
    }
    let lineFrom = resumeAt;
    for (const line of text.slice(resumeAt).split("\n")) {
      lines.push({ pos: lineFrom, state: this.copy(state), buffer: buffer.length });
      this.tokenize(line, lineFrom, state, buffer);
      lineFrom += line.length + 1;
    }
    this.last = { text, lines, buffer, chunks };
    // Lines before the last can't change any more: build their trees in chunks, once.
    for (let done = chunks.at(-1)?.lines ?? 0; done + CHUNK_LINES < lines.length;) {
      const first = lines[done] as LineStart;
      done += CHUNK_LINES;
      const next = lines[done] as LineStart;
      const tree = this.build(
        buffer.slice(first.buffer, next.buffer),
        first.pos,
        next.pos - first.pos,
        1,
      );
      chunks.push({ tree, from: first.pos, lines: done });
    }
    const tail = lines[chunks.at(-1)?.lines ?? 0] as LineStart;
    const tailTree = this.build(buffer.slice(tail.buffer), tail.pos, end - tail.pos, 1);
    return new Tree(
      this.types[0] as NodeType,
      [...chunks.map((chunk) => chunk.tree), tailTree],
      [...chunks.map((chunk) => chunk.from), tail.pos],
      end,
    );
  }

  createParse(
    input: Input,
    _fragments: readonly TreeFragment[],
    ranges: readonly { from: number; to: number }[],
  ): PartialParse {
    let stoppedAt: number | null = null;
    return {
      advance: () =>
        ranges.length === 1 && ranges[0]?.from === 0
          ? this.run(input, ranges[0].to)
          : this.runRanges(input, ranges),
      get parsedPos() {
        return ranges.at(-1)?.to ?? 0;
      },
      stopAt(pos: number) {
        stoppedAt = pos;
      },
      get stoppedAt() {
        return stoppedAt;
      },
    };
  }
}
