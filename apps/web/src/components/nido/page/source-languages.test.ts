import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { all } from "lowlight";
import { format, resolveConfig } from "prettier";
import { expect, it } from "vitest";

/**
 * `source-languages.json`, the picker's languages, is lowlight's: every grammar's name, its name
 * as highlight.js gives it, and its aliases. The labels on code blocks need them before the picker
 * opens, so they are kept here rather than read from lowlight's grammars, which hold about a
 * megabyte. Run this test with `-u` after updating lowlight.
 *
 * lowlight is under the MIT License (`LICENSE-lowlight.md`) and highlight.js under the BSD
 * 3-Clause License (`LICENSE-highlight.js.md`). Update both files when either package changes.
 */

// The highlight.js lowlight reads its grammars with: a grammar gives its name and aliases.
const fromLowlight = createRequire(createRequire(import.meta.url).resolve("lowlight"));
const highlight: Parameters<(typeof all)[string]>[0] = fromLowlight("highlight.js/lib/core");

/** Names highlight.js leaves out, as their language is named elsewhere. */
const MISSING_NAMES: Record<string, string> = {
  dsconfig: "dsconfig",
  php: "PHP",
  "python-repl": "Python REPL",
};

it("holds every language lowlight has, with its name and aliases, A to Z", async () => {
  const order = new Intl.Collator("en", { sensitivity: "base", ignorePunctuation: true });
  const languages = Object.entries(all)
    .map(([name, grammar]) => {
      const read = grammar(highlight);
      return { name, label: read.name ?? MISSING_NAMES[name] ?? name, aliases: read.aliases ?? [] };
    })
    .sort((a, b) => order.compare(a.label, b.label));
  // As the repository formats it.
  const file = join(dirname(fileURLToPath(import.meta.url)), "source-languages.json");
  const config = await resolveConfig(file);
  const json = await format(JSON.stringify(languages), { ...config, filepath: file });
  await expect(json).toMatchFileSnapshot(file);
});
