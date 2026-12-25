import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { Construct, Extension, TokenizeContext } from "micromark-util-types";

// The two patches in `patches/` stop quadratic work: `micromark-util-edit-map` copied the whole
// event list each time a list or quote closed, and `micromark-extension-gfm-autolink-literal` read
// back to an unclosed `[` for every word after it. These tests say when to look at the patches
// again (see "Patched dependencies" in `.agents/rules/tooling.md`).

const PATCHED_PACKAGE = "micromark-util-edit-map";
/** The micromark release whose document tokenizer the patch was checked against. */
const CHECKED_MICROMARK = "4.0.3";

const micromarkEntry = Bun.resolveSync(
  "micromark",
  Bun.resolveSync("mdast-util-from-markdown", import.meta.path),
);
// The same file micromark imports, so changing its prototype reaches the parser.
const editMapEntry = Bun.resolveSync(PATCHED_PACKAGE, micromarkEntry);

function versionNextTo(entry: string): string {
  const manifest: unknown = JSON.parse(readFileSync(join(dirname(entry), "package.json"), "utf8"));
  if (typeof manifest !== "object" || manifest === null || !("version" in manifest)) {
    throw new Error(`No version next to ${entry}`);
  }
  return String(manifest.version);
}

function patchedVersion(name: string): string | undefined {
  const root: unknown = JSON.parse(
    readFileSync(new URL("../../../../../package.json", import.meta.url), "utf8"),
  );
  if (typeof root !== "object" || root === null || !("patchedDependencies" in root)) return;
  const patched = root.patchedDependencies;
  if (typeof patched !== "object" || patched === null) return;
  const key = Object.keys(patched).find((entry) => entry.startsWith(`${name}@`));
  return key?.slice(name.length + 1);
}

/** A Page of `blocks` blocks that alternates nested lists and quotes, so containers keep closing. */
function listsAndQuotes(blocks: number): string {
  return Array.from({ length: blocks }, (_, index) =>
    index % 2 === 0 ? `> Quote ${index}\n> goes on\n` : `- Item ${index}\n  - nested\n`,
  ).join("\n");
}

type Consume = (this: unknown, events: unknown[]) => void;

/** Count event slots instead of timing the parser so CI load can't skew the test. */
async function eventSlotsTouched(source: string): Promise<number> {
  const { EditMap } = (await import(editMapEntry)) as {
    EditMap: { prototype: { consume: Consume } };
  };
  const consume = EditMap.prototype.consume;
  let touched = 0;
  const isSlot = (key: string | symbol) => typeof key === "string" && /^\d+$/u.test(key);
  EditMap.prototype.consume = function (events) {
    const counted = new Proxy(events, {
      get(target, key, receiver) {
        if (isSlot(key)) touched += 1;
        return Reflect.get(target, key, receiver);
      },
      set(target, key, value, receiver) {
        if (isSlot(key)) touched += 1;
        return Reflect.set(target, key, value, receiver);
      },
    });
    consume.call(this, counted);
  };
  try {
    fromMarkdown(source);
  } finally {
    EditMap.prototype.consume = consume;
  }
  return touched;
}

describe("micromark EditMap patch", () => {
  test("applies to the installed versions", () => {
    // Fails on any micromark update, on purpose. Run the test below without the patch: leave the
    // patch out if it passes, and redo it for the new version if it fails.
    expect(versionNextTo(editMapEntry)).toBe(patchedVersion(PATCHED_PACKAGE) ?? "not patched");
    expect(versionNextTo(micromarkEntry)).toBe(CHECKED_MICROMARK);
  });

  test("keeps parse work linear as a Page grows", async () => {
    const small = await eventSlotsTouched(listsAndQuotes(100));
    const large = await eventSlotsTouched(listsAndQuotes(400));
    expect(small).toBeGreaterThan(0);
    // Four times the blocks: linear work grows about 4 times, the unpatched quadratic copy about 16.
    expect(large / small).toBeLessThan(8);
  });
});

const AUTOLINK_PACKAGE = "micromark-extension-gfm-autolink-literal";

const autolinkEntry = Bun.resolveSync(
  AUTOLINK_PACKAGE,
  Bun.resolveSync("micromark-extension-gfm", import.meta.path),
);

function isAutolinkModule(value: unknown): value is { gfmAutolinkLiteral: () => Extension } {
  return (
    typeof value === "object" &&
    value !== null &&
    "gfmAutolinkLiteral" in value &&
    typeof value.gfmAutolinkLiteral === "function"
  );
}

/** Give each bare-URL construct its own tokenizer view to count indexed event reads. */
async function autolinkEventReads(source: string): Promise<number> {
  const loaded: unknown = await import(autolinkEntry);
  if (!isAutolinkModule(loaded)) throw new Error(`${AUTOLINK_PACKAGE} has no gfmAutolinkLiteral`);
  const { gfmAutolinkLiteral } = loaded;
  let reads = 0;
  const counted = (events: unknown[]) =>
    new Proxy(events, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/u.test(key)) reads += 1;
        return Reflect.get(target, key, receiver);
      },
    });
  const extension = gfmAutolinkLiteral();
  const text = extension.text ?? {};
  for (const [code, value] of Object.entries(text)) {
    const constructs = (Array.isArray(value) ? value : [value]).filter(
      (construct): construct is Construct => construct !== undefined,
    );
    text[Number(code)] = constructs.map((construct) => ({
      ...construct,
      tokenize(this: TokenizeContext, effects, ok, nok) {
        const view = new Proxy(this, {
          get: (target, key, receiver) =>
            key === "events" ? counted(target.events) : Reflect.get(target, key, receiver),
        });
        return construct.tokenize.call(view, effects, ok, nok);
      },
    }));
  }
  fromMarkdown(source, { extensions: [extension] });
  return reads;
}

/** One paragraph: a `[` that never closes, then `words` words that could start a bare URL. */
const afterOpenBracket = (words: number) => `[open ${"hello world ".repeat(words)}\n`;

describe("micromark GFM autolink patch", () => {
  test("applies to the installed version", () => {
    // Fails on any update, on purpose. Run the test below without the patch: leave the patch out
    // if it passes, and redo it for the new version if it fails.
    expect(versionNextTo(autolinkEntry)).toBe(patchedVersion(AUTOLINK_PACKAGE) ?? "not patched");
  });

  test("keeps parse work linear after a `[` that never closes", async () => {
    const small = await autolinkEventReads(afterOpenBracket(500));
    const large = await autolinkEventReads(afterOpenBracket(2000));
    expect(small).toBeGreaterThan(0);
    // Four times the words: linear work grows about 4 times, the unpatched walk back about 16.
    expect(large / small).toBeLessThan(8);
  });
});
