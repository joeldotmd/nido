import type { ItemSummary } from "@nido/core/content-contract";
import { describe, expect, it } from "vitest";
import { pageSummary as page } from "@/test/page-summary";
import { pageLinkHref, pageLinkText, pagesBeforeLetter } from "./page-search";

const names = (pages: ItemSummary[]) => pages.map((each) => each.path);

describe("the Pages listed before a letter is typed", () => {
  const listed = [page("Budget.md"), page("trips/Lisbon food.md"), page("Packing list.md")];

  it("puts the Pages open in tabs first, in the tabs' order, then the rest in the list's order", () => {
    const tabs = [{ path: "Packing list.md" }, { path: "Budget.md" }];
    expect(names(pagesBeforeLetter(tabs, listed, "Trip plan.md"))).toEqual([
      "Packing list.md",
      "Budget.md",
      "trips/Lisbon food.md",
    ]);
  });

  it("leaves out the Page typed in, a tab that isn't a listed Page, and lists no Page twice", () => {
    const tabs = [
      { path: "Budget.md" },
      { path: null },
      { path: "photos" },
      { path: "Budget.md" },
      { path: "trips/Lisbon food.md" },
    ];
    expect(names(pagesBeforeLetter(tabs, listed, "trips/Lisbon food.md"))).toEqual([
      "Budget.md",
      "Packing list.md",
    ]);
  });
});

describe("a link to a Page", () => {
  it("goes from the folder of the Page it's in to the Page's file, spaces escaped", () => {
    expect(pageLinkHref("Trip plan.md", page("Packing list.md"))).toBe("Packing%20list.md");
    expect(pageLinkHref("trips/Trip plan.md", page("Budget.md"))).toBe("../Budget.md");
    expect(pageLinkHref("Trip plan.md", page("trips/2025/Lisbon (food).md"))).toBe(
      "trips/2025/Lisbon%20%28food%29.md",
    );
  });

  it("goes to a Page folder's page.md, and from a Page folder inside it", () => {
    expect(pageLinkHref("Trip plan.md", page("trips/Camping", true))).toBe("trips/Camping/page.md");
    expect(pageLinkHref("trips/Camping", page("trips/Budget.md"))).toBe("../Budget.md");
    expect(pageLinkHref("trips", page("trips/Camping", true))).toBe("Camping/page.md");
  });

  it("shows the Page's name, without .md", () => {
    expect(pageLinkText(page("trips/Packing list.md"))).toBe("Packing list");
    expect(pageLinkText(page("trips/Camping", true))).toBe("Camping");
  });
});
