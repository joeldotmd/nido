import { describe, expect, it } from "vitest";

// The Web may use Core's settings and content types and its browser-safe data and pure functions,
// never code that reads the user's files on the server. Two forms are allowed: `import type` from
// `@nido/core/settings-contract`, `@nido/core/content-contract`, `@nido/core/daemon-contract` and
// `@nido/core/fields-contract` (erased from the bundle), and
// imports or re-exports from `@nido/core/icon-roles`, `@nido/core/setting-choices`,
// `@nido/core/addresses`, `@nido/core/item-modes`, `@nido/core/move-review`, `@nido/core/durations`, `@nido/core/trash-text`
// and `@nido/core/trash-shows`, modules that import
// nothing but erased types (`item-modes` also imports Core's pure media types, and `trash-text`
// Core's pure duration format and `setting-choices`), and
// `@nido/core/markdown-reader`, Core's Markdown reader, and `@nido/core/page-text`, Core's Page writer,
// which read only the text they're given.
const sources = import.meta.glob<string>("/src/**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

const ALLOWED_CORE_IMPORTS = [
  /import\s+type\s+\{[^}]*\}\s+from\s+["']@nido\/core\/(?:settings|content|daemon|fields)-contract["'];?/g,
  /(?:import|export)\s+(?:type\s+)?\{[^}]*\}\s+from\s+["']@nido\/core\/(?:icon-roles|setting-choices|addresses|item-modes|move-review|durations|trash-text|trash-shows|markdown-reader|page-text)["'];?/g,
];

function remainingCoreReferences(source: string): boolean {
  const rest = ALLOWED_CORE_IMPORTS.reduce((text, allowed) => text.replace(allowed, ""), source);
  return rest.includes("@nido/core");
}

describe("Core contract boundary", () => {
  it("allows only type imports of @nido/core/settings-contract", () => {
    expect(
      remainingCoreReferences('import type { ThemeId } from "@nido/core/settings-contract";'),
    ).toBe(false);
    expect(remainingCoreReferences('import { readSettings } from "@nido/core";')).toBe(true);
    expect(
      remainingCoreReferences('import { type ThemeId } from "@nido/core/settings-contract";'),
    ).toBe(true);
    expect(remainingCoreReferences('import type { NidoSettings } from "@nido/core";')).toBe(true);
  });

  it("allows only type imports of @nido/core/content-contract, daemon-contract and fields-contract", () => {
    expect(
      remainingCoreReferences('import type { ItemSummary } from "@nido/core/content-contract";'),
    ).toBe(false);
    expect(
      remainingCoreReferences('import { type ItemSummary } from "@nido/core/content-contract";'),
    ).toBe(true);
    expect(
      remainingCoreReferences('import type { HomeAnswer } from "@nido/core/daemon-contract";'),
    ).toBe(false);
    expect(
      remainingCoreReferences('import { type HomeAnswer } from "@nido/core/daemon-contract";'),
    ).toBe(true);
    expect(
      remainingCoreReferences('import type { PageFieldsAt } from "@nido/core/fields-contract";'),
    ).toBe(false);
    expect(
      remainingCoreReferences('import { type PageFieldsAt } from "@nido/core/fields-contract";'),
    ).toBe(true);
  });

  it("allows plain data and pure functions from icon-roles, setting-choices, addresses, item-modes, move-review, durations, trash-text, trash-shows, markdown-reader and page-text only", () => {
    expect(remainingCoreReferences('import { ICON_ROLES } from "@nido/core/icon-roles";')).toBe(
      false,
    );
    expect(
      remainingCoreReferences('import { SETTING_CHOICES } from "@nido/core/setting-choices";'),
    ).toBe(false);
    expect(
      remainingCoreReferences('export { ICON_ROLES as roles } from "@nido/core/icon-roles";'),
    ).toBe(false);
    expect(
      remainingCoreReferences('import { titleSlug, expandId } from "@nido/core/addresses";'),
    ).toBe(false);
    expect(remainingCoreReferences('import { addressModes } from "@nido/core/item-modes";')).toBe(
      false,
    );
    expect(
      remainingCoreReferences(
        'import { moveReview, type MoveReview } from "@nido/core/move-review";',
      ),
    ).toBe(false);
    expect(
      remainingCoreReferences('import { restoreNameTakenText } from "@nido/core/trash-text";'),
    ).toBe(false);
    expect(remainingCoreReferences('import { formatDuration } from "@nido/core/durations";')).toBe(
      false,
    );
    expect(
      remainingCoreReferences(
        'import { isShownInTrash, type TrashShow } from "@nido/core/trash-shows";',
      ),
    ).toBe(false);
    expect(
      remainingCoreReferences(
        'import { readMarkdownBlocks, type ParsedBlock } from "@nido/core/markdown-reader";',
      ),
    ).toBe(false);
    expect(
      remainingCoreReferences('import { pageBody, textWithEdits } from "@nido/core/page-text";'),
    ).toBe(false);
    expect(remainingCoreReferences('import * as roles from "@nido/core/icon-roles";')).toBe(true);
    expect(remainingCoreReferences('import { readSettings } from "@nido/core/settings";')).toBe(
      true,
    );
  });

  it("keeps every Web source inside that rule", () => {
    expect(Object.keys(sources)).toContain("/src/settings/settings-stream.ts");
    expect(Object.keys(sources)).toContain("/src/components/settings/IconPicker.tsx");
    const offenders = Object.entries(sources)
      .filter(([path]) => path !== "/src/core-contract-boundary.test.ts")
      .filter(([, source]) => remainingCoreReferences(source))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });
});
