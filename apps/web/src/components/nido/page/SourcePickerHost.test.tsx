import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * A Page with a code block of no language. Modules are reset so the languages haven't loaded yet.
 */
async function hosting() {
  vi.resetModules();
  const [testing, { Editor }, { SourcePickerHost }, { CodeView }, { pageExtensions }, kinds] =
    await Promise.all([
      import("@testing-library/react"),
      import("@tiptap/react"),
      import("./SourcePickerHost"),
      import("./code-view"),
      import("./page-schema"),
      import("./source-kinds"),
    ]);
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: pageExtensions(CodeView),
    content: {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Before" }] },
        { type: "nidoCode", attrs: { language: null }, content: [{ type: "text", text: "x" }] },
      ],
    },
  });
  testing.render(<SourcePickerHost editor={editor} />);
  const label = editor.view.dom.querySelector<HTMLElement>(".nido-source-kind");
  if (label === null) throw new Error("No label");
  const loaded = () => testing.act(() => kinds.loadLanguages());
  const search = () => testing.screen.queryByRole("combobox", { name: "Search" });
  return { testing, editor, kinds, label, loaded, search };
}

let shown: Awaited<ReturnType<typeof hosting>> | undefined;
afterEach(() => {
  shown?.testing.cleanup();
  shown?.editor.destroy();
  shown = undefined;
  document.body.replaceChildren();
  vi.resetModules();
});

describe("the picker a label opens", () => {
  it("says on the label whether its picker is open", async () => {
    shown = await hosting();
    const { testing, label, loaded, search } = shown;
    expect(shown.kinds.languagesLoaded()).toBe(false);
    expect(label.getAttribute("aria-expanded")).toBe("false");
    testing.fireEvent.click(label);
    await loaded();
    expect(search()).not.toBeNull();
    expect(label.getAttribute("aria-expanded")).toBe("true");
    testing.fireEvent.keyDown(search()!, { key: "Escape" });
    expect(search()).toBeNull();
    expect(label.getAttribute("aria-expanded")).toBe("false");
  });

  it("asked for before the languages load, doesn't open once something is typed meanwhile", async () => {
    shown = await hosting();
    const { testing, editor, label, loaded, search } = shown;
    testing.fireEvent.click(label);
    editor.commands.insertContentAt(1, "a");
    await loaded();
    expect(search()).toBeNull();
    expect(label.getAttribute("aria-expanded")).toBe("false");
    // Now the languages have loaded, it opens at once.
    testing.fireEvent.click(label);
    expect(search()).not.toBeNull();
  });
});
