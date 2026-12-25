import { describe, expect, it } from "vitest";

const sourceFiles = import.meta.glob<string>("/src/**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});
const offenders = (pattern: RegExp, owner?: string) =>
  Object.entries(sourceFiles)
    .filter(([path, source]) => path !== owner && pattern.test(source))
    .map(([path]) => path);

describe("icon library imports", () => {
  // `@nido/ui`'s `src/icons/ui-icon-sources.ts` owns them, and its own test checks that package.
  it("nothing in the Web app imports UI icon libraries", () => {
    expect(
      offenders(/\b(?:from|import)\s*\(?\s*["'](?:@hugeicons\/|lucide-react|@solar-icons\/)/),
    ).toEqual([]);
  });

  const simpleIcons = /\b(?:from|import)\s*\(?\s*["']simple-icons(?:\/|["'])/;
  const simpleIconsOwner = "/src/components/nido/simple-provider-icon-provider.ts";

  it("detects simple-icons imports in their owner", () => {
    expect(sourceFiles[simpleIconsOwner]).toMatch(simpleIcons);
  });

  it("only the owner imports simple-icons", () => {
    expect(offenders(simpleIcons, simpleIconsOwner)).toEqual([]);
  });
});
