import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { demoItem } from "../../../.storybook/demo-items";
import { ItemActionsMenu } from "./ItemActionsMenu";

/** Opens a samples folder's More actions with the bar's actions, and gives its rows. */
async function menuRows() {
  render(
    <ItemActionsMenu
      label="More actions"
      onShowDetails={() => undefined}
      item={demoItem("resources/samples")}
      barActions
      link={() => "/n/samples"}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  await screen.findByRole("menu");
  return screen.getAllByRole("menuitem").map((row) => row.textContent);
}

describe("ItemActionsMenu", () => {
  it("offers Copy link where the browser has a clipboard", async () => {
    expect(await menuRows()).toEqual(["Favorite", "Share", "Copy link", "History", "View details"]);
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
  });
});
