import { markdownLineEnding, markdownSpace } from "micromark-util-character";
import type {
  Code,
  Construct,
  Effects,
  State,
  Token,
  TokenizeContext,
  TokenType,
} from "micromark-util-types";

declare module "micromark-util-types" {
  interface TokenTypeMap {
    colonFence: "colonFence";
    colonFenceOpen: "colonFenceOpen";
    colonFenceOpenSequence: "colonFenceOpenSequence";
    colonFenceNameMarker: "colonFenceNameMarker";
    colonFenceName: "colonFenceName";
    colonFenceOptions: "colonFenceOptions";
    colonFenceContent: "colonFenceContent";
    colonFenceClose: "colonFenceClose";
  }
}

const COLON = 58;
const LEFT_BRACE = 123;
const RIGHT_BRACE = 125;
const MIN_COLONS = 3;
const TAB_SIZE = 4;

/**
 * Consumes up to `max` spaces and tabs as one token. It's `micromark-factory-space` again: a few
 * lines aren't worth a dependency.
 */
export function spaceThen(effects: Effects, ok: State, type: TokenType, max = Infinity): State {
  let size = 0;
  return function start(code: Code) {
    if (markdownSpace(code)) {
      effects.enter(type);
      return inside(code);
    }
    return ok(code);
  };
  function inside(code: Code): State | undefined {
    if (markdownSpace(code) && size++ < max) {
      effects.consume(code);
      return inside;
    }
    effects.exit(type);
    return ok(code);
  }
}

/** Passes when the next line isn't a lazy continuation of a paragraph in an outer container. */
const nonLazyLine: Construct = {
  partial: true,
  tokenize(effects, ok, nok) {
    const self = this;
    return function start(code) {
      effects.enter("lineEnding");
      effects.consume(code);
      effects.exit("lineEnding");
      return (next: Code) => (self.parser.lazy[self.now().line] ? nok(next) : ok(next));
    };
  },
};

/**
 * A fence closes on a line of at least as many colons, so a fence inside another uses fewer. An
 * unclosed fence runs to the end of its container. As in `micromark-extension-directive`'s
 * container directive, the body goes back to the document tokenizer, so it's Markdown with exact
 * positions.
 */
export const colonFence: Construct = {
  name: "colonFence",
  concrete: true,
  tokenize(effects, ok, nok) {
    const self: TokenizeContext = this;
    const tail = self.events[self.events.length - 1];
    const initialSize =
      tail && tail[1].type === "linePrefix" ? tail[2].sliceSerialize(tail[1], true).length : 0;
    let colons = 0;
    let previous: Token | undefined;

    const closingFence: Construct = { partial: true, tokenize: tokenizeClosingFence };

    return start;

    function start(code: Code): State | undefined {
      effects.enter("colonFence");
      effects.enter("colonFenceOpen");
      effects.enter("colonFenceOpenSequence");
      return sequence(code);
    }

    function sequence(code: Code): State | undefined {
      if (code === COLON) {
        effects.consume(code);
        colons++;
        return sequence;
      }
      if (colons < MIN_COLONS || code !== LEFT_BRACE) return nok(code);
      effects.exit("colonFenceOpenSequence");
      return nameMarker(code, nameStart);
    }

    /**
     * Give each brace its own token because micromark's development build rejects characters
     * consumed outside a token.
     */
    function nameMarker(code: Code, next: State): State | undefined {
      effects.enter("colonFenceNameMarker");
      effects.consume(code);
      effects.exit("colonFenceNameMarker");
      return next;
    }

    function nameStart(code: Code): State | undefined {
      if (
        code === null ||
        code === RIGHT_BRACE ||
        markdownLineEnding(code) ||
        markdownSpace(code)
      ) {
        return nok(code);
      }
      effects.enter("colonFenceName");
      return name(code);
    }

    function name(code: Code): State | undefined {
      if (code === RIGHT_BRACE) {
        effects.exit("colonFenceName");
        return nameMarker(code, spaceThen(effects, optionsStart, "whitespace"));
      }
      if (code === null || markdownLineEnding(code) || markdownSpace(code)) return nok(code);
      effects.consume(code);
      return name;
    }

    function optionsStart(code: Code): State | undefined {
      if (code === null || markdownLineEnding(code)) return openAfter(code);
      effects.enter("colonFenceOptions");
      return options(code);
    }

    function options(code: Code): State | undefined {
      if (code === null || markdownLineEnding(code)) {
        effects.exit("colonFenceOptions");
        return openAfter(code);
      }
      effects.consume(code);
      return options;
    }

    function openAfter(code: Code): State | undefined {
      effects.exit("colonFenceOpen");
      if (code === null) return after(code);
      // Checking whether a fence can interrupt a paragraph: it can.
      if (self.interrupt) return ok(code);
      return effects.attempt(nonLazyLine, contentStart, after)(code);
    }

    function contentStart(code: Code): State | undefined {
      if (code === null) return after(code);
      if (markdownLineEnding(code)) {
        return effects.check(nonLazyLine, emptyLineAfter, after)(code);
      }
      effects.enter("colonFenceContent");
      return lineStart(code);
    }

    function emptyLineAfter(code: Code): State | undefined {
      effects.enter("colonFenceContent");
      return lineStart(code);
    }

    function lineStart(code: Code): State | undefined {
      return effects.attempt(
        closingFence,
        contentAfter,
        initialSize ? spaceThen(effects, chunkStart, "linePrefix", initialSize) : chunkStart,
      )(code);
    }

    function chunkStart(code: Code): State | undefined {
      if (code === null) return contentAfter(code);
      if (markdownLineEnding(code)) {
        return effects.check(nonLazyLine, chunkNonLazyStart, contentAfter)(code);
      }
      return chunkNonLazyStart(code);
    }

    function chunkNonLazyStart(code: Code): State | undefined {
      const token = effects.enter("chunkDocument", { contentType: "document", previous });
      if (previous) previous.next = token;
      previous = token;
      return chunk(code);
    }

    function chunk(code: Code): State | undefined {
      if (code === null) {
        exitChunk();
        return contentAfter(code);
      }
      if (markdownLineEnding(code)) {
        return effects.check(nonLazyLine, nonLazyLineAfter, lazyLineAfter)(code);
      }
      effects.consume(code);
      return chunk;
    }

    function nonLazyLineAfter(code: Code): State | undefined {
      effects.consume(code);
      exitChunk();
      return lineStart;
    }

    function lazyLineAfter(code: Code): State | undefined {
      exitChunk();
      return contentAfter(code);
    }

    function exitChunk(): void {
      const token = effects.exit("chunkDocument");
      self.parser.lazy[token.start.line] = false;
    }

    function contentAfter(code: Code): State | undefined {
      effects.exit("colonFenceContent");
      return after(code);
    }

    function after(code: Code): State | undefined {
      effects.exit("colonFence");
      return ok(code);
    }

    function tokenizeClosingFence(
      this: TokenizeContext,
      effects: Effects,
      ok: State,
      nok: State,
    ): State {
      let size = 0;
      const indentedCode = !this.parser.constructs.disable.null?.includes("codeIndented");
      return spaceThen(effects, closeStart, "linePrefix", indentedCode ? TAB_SIZE - 1 : Infinity);

      function closeStart(code: Code): State | undefined {
        effects.enter("colonFenceClose");
        return closeSequence(code);
      }

      function closeSequence(code: Code): State | undefined {
        if (code === COLON) {
          effects.consume(code);
          size++;
          return closeSequence;
        }
        if (size < colons) return nok(code);
        return spaceThen(effects, closeEnd, "whitespace")(code);
      }

      function closeEnd(code: Code): State | undefined {
        if (code !== null && !markdownLineEnding(code)) return nok(code);
        effects.exit("colonFenceClose");
        return ok(code);
      }
    }
  },
};
