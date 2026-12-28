import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoItem } from "../../../.storybook/demo-items";
import { storyWorkspace } from "../../../.storybook/story-router";
import { readNow } from "@/test/move-labels";
import { ItemActionsMenu } from "./ItemActionsMenu";
import { WorkspaceContext } from "./workspace-context";

/**
 * Opens a samples folder's More actions with the bar's actions, outside a Nest unless `inNest`,
 * and gives its rows.
 */
async function menuRows({ inNest = false } = {}) {
  const menu = (
    <ItemActionsMenu
      label="More actions"
      onShowDetails={() => undefined}
      item={readNow(demoItem("resources/samples"))}
      barActions
      link={() => "/n/samples"}
    />
  );
  render(inNest ? <WorkspaceContext value={storyWorkspace}>{menu}</WorkspaceContext> : menu);
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  await screen.findByRole("menu");
  return screen.getAllByRole("menuitem").map((row) => row.textContent);
}

describe("ItemActionsMenu", () => {
  it("offers Copy link where the browser has a clipboard", async () => {
    expect(await menuRows()).toEqual(["Favorite", "Share", "Copy link", "History", "View details"]);
  });

  it("offers Copy path and Copy full path after Copy link in a Nest", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      const rows = await menuRows({ inNest: true });
      expect(rows.slice(0, 5)).toEqual([
        "Favorite",
        "Share",
        "Copy link",
        "Copy path",
        "Copy full path",
      ]);
      fireEvent.click(screen.getByRole("menuitem", { name: "Copy full path" }));
      expect(writeText).toHaveBeenLastCalledWith(
        `${storyWorkspace.nest.rootPath}/resources/samples`,
      );
    } finally {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  describe("with no clipboard, as on an address that isn't secure", () => {
    // The clipboard is a getter on Navigator's prototype.
    const prototype: object = Object.getPrototypeOf(navigator);
    const clipboard = Object.getOwnPropertyDescriptor(prototype, "clipboard");
    beforeEach(() => {
      Reflect.deleteProperty(prototype, "clipboard");
    });
    afterEach(() => {
      if (clipboard) Object.defineProperty(prototype, "clipboard", clipboard);
    });

    it("leaves out Copy link, as the right-click menu does", async () => {
      expect("clipboard" in navigator).toBe(false);
      expect(await menuRows()).toEqual(["Favorite", "Share", "History", "View details"]);
    });

    it("leaves out Copy path and Copy full path in a Nest", async () => {
      const rows = await menuRows({ inNest: true });
      expect(rows).not.toContain("Copy path");
      expect(rows).not.toContain("Copy full path");
    });
  });
});
