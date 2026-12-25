import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { CalloutKindMenu } from "./CalloutKindMenu";
import { pageExtensions } from "./page-schema";
import { PageTyping } from "./page-typing";

/** A Page with a paragraph and a callout of `kind`, titled, with the menu's host. */
function hosting(kind = "warning", editable = true) {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    editable,
    extensions: [...pageExtensions(), PageTyping],
    content: {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Packing." }] },
        {
          type: "callout",
          attrs: { kind },
          content: [
            { type: "calloutTitle", content: [{ type: "text", text: "Before you go" }] },
            { type: "paragraph", content: [{ type: "text", text: "Check the poles." }] },
          ],
        },
      ],
    },
  });
  render(<CalloutKindMenu editor={editor} />);
  const label = () => {
    const found = editor.view.dom.querySelector<HTMLElement>(".nido-callout-kind [data-pick]");
    if (found === null) throw new Error("No label button");
    return found;
  };
  return { editor, label };
}

let shown: ReturnType<typeof hosting> | undefined;
afterEach(() => {
  cleanup();
  shown?.editor.destroy();
  shown = undefined;
  document.body.replaceChildren();
});

const menu = () => screen.queryByRole("menu", { name: "Callout kind" });
const rows = () =>
  screen
    .getAllByRole("menuitemradio")
    .map((row) => [row.textContent, row.getAttribute("aria-checked")]);

describe("the kind menu a callout's label opens", () => {
  it("is a button where the Page can be edited, and only its name where it can't", () => {
    shown = hosting();
    expect(shown.label().textContent).toBe("Warning");
    expect(shown.label().getAttribute("role")).toBe("button");
    expect(shown.label().getAttribute("aria-haspopup")).toBe("menu");
    expect(shown.label().getAttribute("aria-expanded")).toBe("false");
    act(() => shown!.editor.setEditable(false));
    expect(shown.label().getAttribute("role")).toBeNull();
    expect(shown.label().getAttribute("tabindex")).toBeNull();
  });

  it("lists the five kinds, the callout's checked, then a line and Turn into quote", async () => {
    shown = hosting();
    fireEvent.click(shown.label());
    expect(await screen.findByRole("menu", { name: "Callout kind" })).not.toBeNull();
    expect(rows()).toEqual([
      ["Note", "false"],
      ["Tip", "false"],
      ["Important", "false"],
      ["Warning", "true"],
      ["Caution", "false"],
    ]);
    expect(screen.getByRole("separator")).not.toBeNull();
    expect(screen.getByRole("menuitem", { name: "Turn into quote" })).not.toBeNull();
    expect(shown.label().getAttribute("aria-expanded")).toBe("true");
  });

  it("checks no row for a kind it doesn't offer", async () => {
    shown = hosting("danger");
    expect(shown.label().textContent).toBe("Danger");
    fireEvent.click(shown.label());
    await screen.findByRole("menu", { name: "Callout kind" });
    expect(rows().every(([, checked]) => checked === "false")).toBe(true);
  });

  it("a pick changes the kind, closes the menu, and the label says the new one", async () => {
    shown = hosting();
    fireEvent.click(shown.label());
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Tip" }));
    expect(shown.editor.state.doc.child(1).attrs.kind).toBe("tip");
    expect(shown.label().textContent).toBe("Tip");
    await act(async () => {});
    expect(menu()).toBeNull();
  });

  it("opens from the keyboard: Enter on the focused label", async () => {
    shown = hosting();
    shown.label().focus();
    fireEvent.keyDown(shown.label(), { key: "Enter" });
    expect(await screen.findByRole("menu", { name: "Callout kind" })).not.toBeNull();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Caution" }));
    expect(shown.editor.state.doc.child(1).attrs.kind).toBe("caution");
  });

  it("Escape on a menu Enter opened gives the focus back to the label", async () => {
    shown = hosting();
    shown.label().focus();
    fireEvent.keyDown(shown.label(), { key: "Enter" });
    fireEvent.keyDown(await screen.findByRole("menu", { name: "Callout kind" }), {
      key: "Escape",
    });
    await waitFor(() => expect(menu()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(shown!.label()));
    expect(shown.label().getAttribute("aria-expanded")).toBe("false");
  });

  it("Escape on a menu a click opened gives the focus back to the Page", async () => {
    shown = hosting();
    fireEvent.click(shown.label());
    fireEvent.keyDown(await screen.findByRole("menu", { name: "Callout kind" }), {
      key: "Escape",
    });
    await waitFor(() => expect(menu()).toBeNull());
    await waitFor(() => expect(shown!.editor.view.hasFocus()).toBe(true));
  });

  it("leaves the focus where it went meanwhile, as in another menu", async () => {
    shown = hosting();
    const other = document.createElement("button");
    document.body.append(other);
    fireEvent.click(shown.label());
    await screen.findByRole("menu", { name: "Callout kind" });
    act(() => other.focus());
    fireEvent.keyDown(document.activeElement ?? other, { key: "Escape" });
    await waitFor(() => expect(menu()).toBeNull());
    await act(async () => {});
    expect(document.activeElement).toBe(other);
    expect(shown.editor.view.hasFocus()).toBe(false);
  });

  it.each([true, false])(
    "after a pick, the focus is in the callout, so typing goes there (opened by keys: %s)",
    async (keys) => {
      shown = hosting();
      if (keys) {
        shown.label().focus();
        fireEvent.keyDown(shown.label(), { key: "Enter" });
      } else fireEvent.click(shown.label());
      fireEvent.click(await screen.findByRole("menuitemradio", { name: "Tip" }));
      await waitFor(() => expect(menu()).toBeNull());
      await waitFor(() => expect(shown!.editor.view.hasFocus()).toBe(true));
      const { $from } = shown.editor.state.selection;
      expect($from.node(1).type.name).toBe("callout");
    },
  );

  it("Turn into quote makes the callout a quote, its title its first line", async () => {
    shown = hosting();
    fireEvent.click(shown.label());
    fireEvent.click(await screen.findByRole("menuitem", { name: "Turn into quote" }));
    const quote = shown.editor.state.doc.child(1);
    expect(quote.type.name).toBe("blockquote");
    expect(quote.firstChild?.textContent).toBe("Before you go");
  });

  it("opens nothing where the Page can't be edited", async () => {
    shown = hosting("warning", false);
    fireEvent.click(shown.label());
    await act(async () => {});
    expect(menu()).toBeNull();
  });
});
