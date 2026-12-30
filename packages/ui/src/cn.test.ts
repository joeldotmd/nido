import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { cn } from "./cn";

// When `cn` mistakes a text size for a color, the next color class replaces the size.
test("keeps both the size and the color for every text size in tokens.css", () => {
  const tokens = readFileSync(path.join(import.meta.dir, "tokens.css"), "utf8");
  const sizes = [...tokens.matchAll(/--text-([\w-]+?): /g)]
    .map(([, name = ""]) => name)
    .filter((name) => !name.includes("--"));
  expect(sizes.length).toBeGreaterThan(20);
  const lost = sizes.filter(
    (name) => cn(`text-${name}`, "text-foreground") !== `text-${name} text-foreground`,
  );
  expect(lost).toEqual([]);
});
