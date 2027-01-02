import { describe, expect, test } from "bun:test";
import { changedItems, lineWords } from "./changed-items";
import type { LinkPlaces } from "./item-links";

const places: LinkPlaces = {
  folder: "~/nest/projects/site",
  nestFolders: ["/home/demo/nest", "~/nest"],
  complete: true,
};
const file = (path: string) => ({ path, added: 2, removed: 1 });
const paths = (items: { path: string | null }[]) => items.map(({ path }) => path);

describe("changedItems", () => {
  test("splits Pages from other files, with a Page folder in place of its page.md", () => {
    const files = [file("notes.md"), file("src/a.ts"), file("plan/page.md"), file("page.md")];
    const { pages, others } = changedItems(files, places);
    expect(paths(pages)).toEqual(["projects/site/notes.md", "projects/site/plan", "projects/site"]);
    expect(others).toEqual([
      { path: "projects/site/src/a.ts", written: "src/a.ts", added: 2, removed: 1 },
    ]);
  });

  test.each(["~/code/app", "/srv/app"])("has no Pages and opens nothing from %s", (folder) => {
    const { pages, others } = changedItems([file("notes.md"), file("a.ts")], { ...places, folder });
    expect(pages).toEqual([]);
    expect(paths(others)).toEqual([null, null]);
  });

  test("keeps the split while the folder isn't known yet", () => {
    const { pages, others } = changedItems([file("notes.md"), file("a.ts")], null);
    expect([paths(pages), paths(others)]).toEqual([[null], [null]]);
  });
});

test("lineWords names the lines for a screen reader", () => {
  expect(lineWords({ added: 1, removed: 0 })).toEqual({
    shown: "+1 −0",
    spoken: "1 line added, 0 lines removed",
  });
});
