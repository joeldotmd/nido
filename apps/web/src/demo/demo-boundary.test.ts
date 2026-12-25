import { describe, expect, it } from "vitest";

// Keep recordings and the worker out of production imports. The app enters the demo only through
// start-demo.
const sources = import.meta.glob<string>(["/src/**/*.{ts,tsx}", "/.storybook/**/*.{ts,tsx}"], {
  query: "?raw",
  import: "default",
  eager: true,
});

// `@/demo/<module>`, or a relative path into `src/demo`.
const demoImport = /["'](?:@|\.{1,2}(?:\/\.\.)*)\/demo\/([\w-]+)["']/g;

const demoImportsOf = (source: string) =>
  [...source.matchAll(demoImport)].map(([, module]) => module);

const mayUseDemo = (path: string) =>
  path.startsWith("/src/demo/") ||
  path.startsWith("/src/test/") ||
  path.startsWith("/.storybook/") ||
  /\.(stories|test)\.tsx?$/.test(path);

describe("demo boundary", () => {
  it("lets only the demo, Storybook, stories and tests import the demo", () => {
    const importers = Object.entries(sources)
      .filter(([path, source]) => !mayUseDemo(path) && demoImportsOf(source).length > 0)
      .map(([path]) => path);

    expect(importers).toEqual(["/src/App.tsx"]);
  });

  it("lets the app import only start-demo", () => {
    expect(demoImportsOf(sources["/src/App.tsx"] ?? "")).toEqual(["start-demo"]);
  });
});
