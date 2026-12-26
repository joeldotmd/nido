import { describe, expect, it } from "vitest";
import { demoItem } from "../../../.storybook/demo-items";
import { hiddenReason, itemTypeLabel } from "./item-labels";

const revealed = (path: string, kind: "container" | "file" = "container") => ({
  ...demoItem("resources/samples/sample.png"),
  kind,
  path,
  name: path.split("/").at(-1)!,
  hidden: { gitIgnored: false, revealedBy: "implementation" as const },
});

describe("hiddenReason for Nido's own entries", () => {
  it("names .nido, a repository's .git and what's inside them", () => {
    expect(hiddenReason(revealed(".nido"))).toBe("Hidden: Nido's own folder");
    expect(hiddenReason(revealed(".nido/catalog"))).toBe("Hidden: in Nido's own folder");
    expect(hiddenReason(revealed("code/app/.git"))).toBe("Hidden: Git's own folder");
    expect(hiddenReason(revealed("code/app/.git/HEAD", "file"))).toBe(
      "Hidden: in Git's own folder",
    );
  });

  it("calls a worktree's .git file a file, and page.md a Page file", () => {
    expect(hiddenReason(revealed("code/wt/.git", "file"))).toBe("Hidden: Git's own file");
    expect(hiddenReason(revealed("areas/health/page.md", "file"))).toBe("Nido's page file");
  });
});

describe("itemTypeLabel", () => {
  it("names each type on its own, with no product name before it", () => {
    expect(itemTypeLabel(demoItem("resources/manual-page"))).toBe("Page");
    expect(itemTypeLabel(demoItem("projects/general-project"))).toBe("Project");
    expect(itemTypeLabel(demoItem("resources/samples"))).toBe("Folder");
  });
});
