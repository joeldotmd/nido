import { markdownLineEnding, markdownSpace } from "micromark-util-character";
import type { Code, Construct, State } from "micromark-util-types";
import { WIKI_LINK_BAR_CODE } from "./wiki-link-bars.js";

declare module "micromark-util-types" {
  interface TokenTypeMap {
    wikiLink: "wikiLink";
    wikiLinkMarker: "wikiLinkMarker";
    wikiLinkTarget: "wikiLinkTarget";
    wikiLinkLabel: "wikiLinkLabel";
  }
}

const LEFT_BRACKET = 91;
const BACKSLASH = 92;
const RIGHT_BRACKET = 93;
const VERTICAL_BAR = 124;

function ends(code: Code): boolean {
  return code === null || markdownLineEnding(code) || code === LEFT_BRACKET;
}

/** `\|`, looked ahead at before deciding whether a `\` belongs to the target. */
const escapedBar: Construct = {
  tokenize(effects, ok, nok) {
    return start;

    function start(code: Code): State | undefined {
      effects.enter("wikiLinkMarker");
      effects.consume(code);
      return bar;
    }

    function bar(code: Code): State | undefined {
      if (code !== VERTICAL_BAR) return nok(code);
      effects.consume(code);
      effects.exit("wikiLinkMarker");
      return ok;
    }
  },
  partial: true,
};

/**
 * The target, and the label when there is one, can't be blank and must be on one line. Anything
 * else falls back to ordinary Markdown. `\|` separates too: a table cell needs the bar escaped, so
 * the backslash belongs to the separator, not the target.
 */
export const wikiLink: Construct = {
  name: "wikiLink",
  // Before the link construct, which would otherwise take the first `[`.
  add: "before",
  tokenize(effects, ok, nok) {
    // Characters other than spaces in the target, then in the label.
    let filled = 0;
    return start;

    function start(code: Code): State | undefined {
      effects.enter("wikiLink");
      effects.enter("wikiLinkMarker");
      effects.consume(code);
      return openSecond;
    }

    function openSecond(code: Code): State | undefined {
      if (code !== LEFT_BRACKET) return nok(code);
      effects.consume(code);
      effects.exit("wikiLinkMarker");
      effects.enter("wikiLinkTarget");
      return target;
    }

    function target(code: Code): State | undefined {
      if (code === BACKSLASH) return effects.check(escapedBar, separator, targetCharacter)(code);
      // The stand-in for a bar, in a link inside a table row (`wiki-link-bars.ts`).
      if (code === VERTICAL_BAR || code === WIKI_LINK_BAR_CODE) return separator(code);
      if (code === RIGHT_BRACKET) {
        if (filled === 0) return nok(code);
        effects.exit("wikiLinkTarget");
        return close(code);
      }
      return targetCharacter(code);
    }

    function targetCharacter(code: Code): State | undefined {
      if (ends(code)) return nok(code);
      if (!markdownSpace(code)) filled++;
      effects.consume(code);
      return target;
    }

    function separator(code: Code): State | undefined {
      if (filled === 0) return nok(code);
      effects.exit("wikiLinkTarget");
      effects.enter("wikiLinkMarker");
      return separatorCharacter(code);
    }

    /** The `|`, after its `\` when escaped. */
    function separatorCharacter(code: Code): State | undefined {
      effects.consume(code);
      if (code === BACKSLASH) return separatorCharacter;
      effects.exit("wikiLinkMarker");
      filled = 0;
      effects.enter("wikiLinkLabel");
      return label;
    }

    function label(code: Code): State | undefined {
      if (code === RIGHT_BRACKET) {
        if (filled === 0) return nok(code);
        effects.exit("wikiLinkLabel");
        return close(code);
      }
      if (ends(code)) return nok(code);
      if (!markdownSpace(code)) filled++;
      effects.consume(code);
      return label;
    }

    function close(code: Code): State | undefined {
      effects.enter("wikiLinkMarker");
      effects.consume(code);
      return closeSecond;
    }

    function closeSecond(code: Code): State | undefined {
      if (code !== RIGHT_BRACKET) return nok(code);
      effects.consume(code);
      effects.exit("wikiLinkMarker");
      effects.exit("wikiLink");
      return ok;
    }
  },
};
