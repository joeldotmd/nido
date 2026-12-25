import { describe, expect, it } from "vitest";
import { demoItem } from "../../../../.storybook/demo-items";
import { holdsItems, onlyNamed, pickedUpload } from "./picked-files";

/** A file as a folder picker gives it, with its path from the chosen folder. */
function inFolder(path: string) {
  const file = new File(["x"], path.split("/").at(-1) ?? path);
  Object.defineProperty(file, "webkitRelativePath", { value: path });
  return file;
}

describe("picked files", () => {
  it("makes each picked file an item of its own", () => {
    const picked = pickedUpload([new File(["a"], "a.txt"), new File(["b"], "b.txt")]);
    expect(picked.items).toEqual([
      { name: "a.txt", kind: "file" },
      { name: "b.txt", kind: "file" },
    ]);
    expect(picked.entries.map((entry) => entry.path)).toEqual(["a.txt", "b.txt"]);
  });

  it("makes a picked folder one item, its files under its name", () => {
    const picked = pickedUpload([inFolder("photos/a.jpg"), inFolder("photos/trip/b.jpg")]);
    expect(picked.items).toEqual([{ name: "photos", kind: "folder" }]);
    expect(picked.entries.map((entry) => entry.path)).toEqual([
      "photos/a.jpg",
      "photos/trip/b.jpg",
    ]);
  });

  it("keeps only the named items, for Retry", () => {
    const picked = pickedUpload([new File(["a"], "a.txt"), inFolder("photos/a.jpg")]);
    const retry = onlyNamed(picked, new Set(["photos"]));
    expect(retry.items).toEqual([{ name: "photos", kind: "folder" }]);
    expect(retry.entries.map((entry) => entry.path)).toEqual(["photos/a.jpg"]);
  });

  it("holds items in folders, folder Pages, Projects and the Nest's top, not files or links", () => {
    for (const path of [".", "resources", "resources/notes", "projects/general-project"]) {
      expect(holdsItems(demoItem(path))).toBe(true);
    }
    for (const path of ["inbox/quick-note.md", "resources/syntax-tour-link"]) {
      expect(holdsItems(demoItem(path))).toBe(false);
    }
  });
});
