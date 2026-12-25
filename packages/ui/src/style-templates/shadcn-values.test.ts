import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { followedParts, mappedShadcnParts, nidoParts } from "./parts";
import { shadcnStyles, shadcnValues } from "./shadcn-values";

const components = path.resolve(import.meta.dir, "../components");
const componentSources = [...new Bun.Glob("*.tsx").scanSync({ cwd: components })]
  .filter((file) => !file.endsWith(".stories.tsx"))
  .map((file) => readFileSync(path.join(components, file), "utf8"))
  .join("\n");

describe("shadcn's values", () => {
  test("say which shadcn/ui commit and files they come from", () => {
    const { source } = shadcnValues;
    expect(source.repository).toBe("https://github.com/shadcn-ui/ui");
    expect(source.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(Number.isNaN(Date.parse(source.date))).toBe(false);
    expect(Object.keys(source.files)).toEqual(
      expect.arrayContaining(
        shadcnStyles.map((style) => `apps/v4/registry/styles/style-${style}.css`),
      ),
    );
    for (const hash of Object.values(source.files)) expect(hash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  test("hold every mapped part in every style", () => {
    const missing = shadcnStyles.flatMap((style) =>
      mappedShadcnParts
        .filter((part) => !shadcnValues.styles[style][part])
        .map((part) => `${style} ${part}`),
    );
    expect(missing).toEqual([]);
  });

  test("set something for every mapped part in at least one style", () => {
    const unset = mappedShadcnParts.filter((part) =>
      shadcnStyles.every(
        (style) => Object.keys(shadcnValues.styles[style][part] ?? {}).length === 0,
      ),
    );
    expect(unset).toEqual([]);
  });

  test("hold Luma's default button", () => {
    expect(shadcnValues.styles.luma["cn-button-size-default"]?.["&"]).toMatchObject({
      height: "calc(var(--spacing) * 9)",
      "padding-inline": "calc(var(--spacing) * 3)",
    });
    expect(shadcnValues.theme["--radius"]).toBe("0.625rem");
  });
});

describe("Nido's parts", () => {
  test("follow parts that set every property they list, in Luma", () => {
    const unset = Object.entries(followedParts).flatMap(([part, { follows, properties }]) =>
      properties
        .filter((property) =>
          follows.every((shadcnPart) => !shadcnValues.styles.luma[shadcnPart]?.["&"]?.[property]),
        )
        .map((property) => `${part} ${property}`),
    );
    expect(unset).toEqual([]);
  });

  test("name a data-slot that a basic component sets", () => {
    const slots = Object.keys(nidoParts).map((part) => part.split(" ")[0]);
    expect(slots.filter((slot) => !componentSources.includes(`slot="${slot}"`))).toEqual([]);
  });
});
