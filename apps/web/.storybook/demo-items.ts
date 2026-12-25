import type { ItemSummary } from "@nido/core/content-contract";
import { demoAnswers } from "@/demo/demo-answers";

/** The demo Nest's item at `path`; "." is the Nest's top folder. */
export function demoItem(path: string): ItemSummary {
  const item = path === "." ? demoAnswers.listings.shown["."]?.parent : demoAnswers.byPath[path];
  if (!item) throw new Error(`The demo Nest has no item at ${path}.`);
  return item;
}

/** What the demo Nest's folder at `path` lists, with hidden items when `withHidden`. */
export function demoFolderItems(path: string, { withHidden = false } = {}): ItemSummary[] {
  const listing = demoAnswers.listings[withHidden ? "withHidden" : "shown"][path];
  if (!listing) throw new Error(`The demo Nest has no folder at ${path}.`);
  return listing.items;
}

/** `count` copies of a demo file, numbered, for large-folder stories. */
export function manyDemoFiles(count: number): ItemSummary[] {
  const file = demoItem("resources/samples/notes.txt");
  return Array.from({ length: count }, (_, index) => {
    const name = `note-${String(index + 1).padStart(4, "0")}.txt`;
    return { ...file, name, path: `resources/samples/${name}`, id: null };
  });
}
