import { describe, expect, it } from "bun:test";
import { emptyTrashText, isShownInTrash, isTrashShow, trashEmptyText } from "./trash-shows";

const row = (fields: Partial<Parameters<typeof isShownInTrash>[0]>) => ({
  kind: "file",
  role: null,
  pages: 0,
  projects: 0,
  ...fields,
});

describe("isShownInTrash", () => {
  it("shows everything under All", () => {
    expect(isShownInTrash(row({}), "all")).toBe(true);
    expect(isShownInTrash(row({ kind: "container" }), "all")).toBe(true);
  });

  it("shows Pages, Projects included, under Pages", () => {
    expect(isShownInTrash(row({ kind: "page" }), "pages")).toBe(true);
    expect(isShownInTrash(row({ kind: "page", role: "project" }), "pages")).toBe(true);
    expect(isShownInTrash(row({}), "pages")).toBe(false);
    expect(isShownInTrash(row({ kind: "container" }), "pages")).toBe(false);
  });

  it("shows only Projects under Projects", () => {
    expect(isShownInTrash(row({ kind: "page", role: "project" }), "projects")).toBe(true);
    expect(isShownInTrash(row({ kind: "page" }), "projects")).toBe(false);
    expect(isShownInTrash(row({ kind: "page", role: "area" }), "projects")).toBe(false);
  });

  it("shows a folder with Pages or Projects inside under those lists", () => {
    const withPages = row({ kind: "container", pages: 2 });
    expect(isShownInTrash(withPages, "pages")).toBe(true);
    expect(isShownInTrash(withPages, "projects")).toBe(false);
    const withProject = row({ kind: "container", pages: 1, projects: 1 });
    expect(isShownInTrash(withProject, "pages")).toBe(true);
    expect(isShownInTrash(withProject, "projects")).toBe(true);
  });
});

describe("isTrashShow", () => {
  it("knows the lists and nothing else", () => {
    expect(isTrashShow("pages")).toBe(true);
    expect(isTrashShow("explorer")).toBe(false);
    expect(isTrashShow(undefined)).toBe(false);
  });
});

describe("trashEmptyText", () => {
  it("says the trash is empty under All, and names the list under another", () => {
    expect(trashEmptyText("all")).toEqual({
      title: "Trash is empty",
      body: "Items you move to trash show up here.",
    });
    expect(trashEmptyText("pages")).toEqual({
      title: "No Pages in the trash",
      body: "Pages you move to trash show up here.",
    });
    expect(trashEmptyText("projects").title).toBe("No Projects in the trash");
  });
});

describe("emptyTrashText", () => {
  it("counts the items, and names the list under a filter", () => {
    expect(emptyTrashText(6, "all")).toBe(
      "This will permanently delete all (6) items in the trash.",
    );
    expect(emptyTrashText(1, "all")).toBe(
      "This will permanently delete the (1) item in the trash.",
    );
    expect(emptyTrashText(4, "pages")).toBe(
      "This will permanently delete all (4) items under “Pages” in the trash.",
    );
    expect(emptyTrashText(1, "projects")).toBe(
      "This will permanently delete the (1) item under “Projects” in the trash.",
    );
  });
});
