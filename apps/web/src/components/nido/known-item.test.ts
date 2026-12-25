import { describe, expect, it } from "vitest";
import { demoItem } from "../../../.storybook/demo-items";
import { contentKeys } from "@/api/content-queries";
import { cachedSummary, knownItem } from "./known-item";

const script = { ...demoItem("resources/samples/script.ts"), id: "0190-script" };
const nestId = "0190-nest";
const listing = (path: string, items: unknown[]) =>
  [contentKeys.folder(nestId, path), { parent: demoItem("resources/samples"), items }] as const;

describe("knownItem", () => {
  const tab = { label: "old-name.ts", kind: "file" as const, path: "old/old-name.ts" };

  it("takes the name, path, kind and modes from memory first", () => {
    expect(
      knownItem({ address: { id: script.id, title: "x" }, cached: script, tab }),
    ).toMatchObject({
      name: "script.ts",
      path: "resources/samples/script.ts",
      kind: "file",
      modes: { modes: script.modes, preview: script.preview },
    });
  });

  it("takes the name and path from the open tab next, and guesses the modes from that name", () => {
    expect(
      knownItem({ address: { id: script.id, kind: "f", title: "x" }, cached: null, tab }),
    ).toMatchObject({
      name: "old-name.ts",
      nameLength: 11,
      path: "old/old-name.ts",
      kind: "file",
      modes: { modes: ["source"], preview: "text" },
    });
  });

  it("titles a Nido Page by its title, from memory or its tab, and names it from its path", () => {
    const page = { ...demoItem("resources/manual-page"), id: "0190-manual" };
    expect(knownItem({ address: { id: page.id }, cached: page, tab: null })).toMatchObject({
      name: "manual-page",
      title: "Manual Page",
    });
    // Its tab shows its title, so the name comes from the tab's path.
    const pageTab = { label: "Manual Page", kind: "page" as const, path: "resources/manual-page" };
    expect(knownItem({ address: { id: page.id }, cached: null, tab: pageTab })).toMatchObject({
      name: "manual-page",
      title: "Manual Page",
    });
    // A file has no title: its name stands in.
    expect(knownItem({ address: { id: script.id }, cached: script, tab: null }).title).toBe(
      "script.ts",
    );
  });

  it("takes a folder's items from its listing in memory, at its best known path", () => {
    const items = [script];
    const known = knownItem({
      address: { id: "0190-samples" },
      cached: { ...demoItem("resources/samples"), id: "0190-samples" },
      tab: null,
      listingAt: (path) =>
        path === "resources/samples"
          ? { parent: demoItem("resources/samples"), items, hiddenCount: 0, revision: "" }
          : null,
    });
    expect(known.children).toBe(items);
  });

  it("takes the name from the path form's path", () => {
    expect(
      knownItem({ address: { path: "resources/samples/notes.txt" }, cached: null, tab: null }),
    ).toMatchObject({ name: "notes.txt", path: "resources/samples/notes.txt", kind: null });
  });

  it("knows only the title's length from the address alone", () => {
    expect(
      knownItem({
        address: { id: script.id, kind: "f", title: "script-ts" },
        cached: null,
        tab: null,
      }),
    ).toEqual({
      name: null,
      title: null,
      nameLength: 9,
      path: null,
      kind: null,
      modes: { modes: ["source"], preview: "text" },
      size: null,
      children: null,
      seed: script.id,
    });
  });

  it("guesses no modes without the address's kind, as the path form has none", () => {
    expect(knownItem({ address: { path: "resources/x.ts" }, cached: null, tab: null }).modes).toBe(
      null,
    );
  });
});

describe("cachedSummary", () => {
  it("finds an item by its exact ID in any cached answer", () => {
    const pages = [
      contentKeys.pages(nestId),
      { groups: [{ groupPath: ".", groupName: "Personal", pages: [script] }] },
    ] as const;
    expect(cachedSummary([pages], { id: script.id })).toBe(script);
    expect(cachedSummary([listing("resources/samples", [script])], { id: script.id })).toBe(script);
    expect(
      cachedSummary([[contentKeys.itemByPath(nestId, script.path), script]], { id: script.id }),
    ).toBe(script);
  });

  it("matches only the exact ID, never another item's path or a partial ID", () => {
    const entries = [listing("resources/samples", [script])];
    expect(cachedSummary(entries, { id: "0190" })).toBeNull();
    // With an ID, the path doesn't count: it may be stale.
    expect(cachedSummary(entries, { id: "0190-other", path: script.path })).toBeNull();
  });

  it("finds an item by its path when the address has no ID", () => {
    const entries = [listing("resources/samples", [{ ...script, id: null }])];
    expect(cachedSummary(entries, { path: script.path })?.name).toBe("script.ts");
  });

  it("skips answers that aren't summaries, such as a Page's document", () => {
    const document = [contentKeys.pageDocument(nestId, script.path), { blocks: [script] }] as const;
    expect(cachedSummary([document, listing("x", [null, "x"])], { id: script.id })).toBeNull();
  });
});
