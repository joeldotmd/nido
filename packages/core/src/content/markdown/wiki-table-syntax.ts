import { markdownLineEnding } from "micromark-util-character";
import type { Code, Construct, State } from "micromark-util-types";
import { spaceThen } from "./colon-fence-syntax.js";

declare module "micromark-util-types" {
  interface TokenTypeMap {
    wikiTable: "wikiTable";
    wikiTableLine: "wikiTableLine";
  }
}

const EXCLAMATION = 33;
const LEFT_BRACE = 123;
const VERTICAL_BAR = 124;
const RIGHT_BRACE = 125;

/**
 * Passes when the next line is one of a wiki table's: not a lazy line of an outer container, at
 * most three spaces in, and starting with `|` or `!`. With `closing` false, a `|}` line doesn't
 * count, since it's no row.
 */
function nextLine(closing: boolean): Construct {
  return {
    partial: true,
    tokenize(effects, ok, nok) {
      const self = this;
      return function start(code: Code): State | undefined {
        effects.enter("lineEnding");
        effects.consume(code);
        effects.exit("lineEnding");
        return lineStart;
      };

      function lineStart(code: Code): State | undefined {
        if (self.parser.lazy[self.now().line]) return nok(code);
        return spaceThen(effects, first, "linePrefix", 3)(code);
      }

      function first(code: Code): State | undefined {
        if (code === EXCLAMATION) return ok(code);
        if (code !== VERTICAL_BAR) return nok(code);
        if (closing) return ok(code);
        effects.enter("wikiTableLine");
        effects.consume(code);
        return afterBar;
      }

      function afterBar(code: Code): State | undefined {
        effects.exit("wikiTableLine");
        return code === RIGHT_BRACE ? nok(code) : ok(code);
      }
    },
  };
}

/** The next line of a table, its `|}` line included. */
const rowLine = nextLine(true);
/** The line after `{|`, when it's a row: whether the table can interrupt a paragraph. */
const firstRow = nextLine(false);

/**
 * Require a row after `{|` or leave it as text. Without `|}`, stop at the first non-row line so
 * the table can't swallow later blocks.
 */
export const wikiTable: Construct = {
  name: "wikiTable",
  // Not concrete, so micromark still looks for a new container on each line and reads a quote or
  // list after a stray `{|` line.
  tokenize(effects, ok, nok) {
    const self = this;
    let rows = 0;
    return start;

    function start(code: Code): State | undefined {
      if (code !== LEFT_BRACE) return nok(code);
      effects.enter("wikiTable");
      effects.enter("wikiTableLine");
      effects.consume(code);
      return openBar;
    }

    function openBar(code: Code): State | undefined {
      if (code !== VERTICAL_BAR) return nok(code);
      effects.consume(code);
      return line;
    }

    function line(code: Code): State | undefined {
      if (code === null || markdownLineEnding(code)) {
        effects.exit("wikiTableLine");
        return lineEnd(code);
      }
      effects.consume(code);
      return line;
    }

    function lineEnd(code: Code): State | undefined {
      if (code === null) return done(code);
      // Checking whether a table can interrupt a paragraph: it can, when a row follows.
      if (self.interrupt) return effects.check(firstRow, ok, nok)(code);
      return effects.attempt(rowLine, rowStart, done)(code);
    }

    function rowStart(code: Code): State | undefined {
      rows++;
      effects.enter("wikiTableLine");
      effects.consume(code);
      return code === VERTICAL_BAR ? afterBar : line;
    }

    /** `|}` closes the table with its line. */
    function afterBar(code: Code): State | undefined {
      if (code !== RIGHT_BRACE) return line(code);
      // The closing line isn't a row.
      rows--;
      effects.consume(code);
      return closingLine;
    }

    function closingLine(code: Code): State | undefined {
      if (code === null || markdownLineEnding(code)) {
        effects.exit("wikiTableLine");
        return done(code);
      }
      effects.consume(code);
      return closingLine;
    }

    function done(code: Code): State | undefined {
      if (rows === 0) return nok(code);
      effects.exit("wikiTable");
      return ok(code);
    }
  },
};
