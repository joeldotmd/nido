import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@nido/ui";
import { EditorActions } from "./EditorActions";

const { loadSourceViewer } = vi.hoisted(() => ({ loadSourceViewer: vi.fn(async () => ({})) }));
vi.mock("./source-viewer-loader", () => ({ loadSourceViewer }));

afterEach(() => {
  cleanup();
  loadSourceViewer.mockClear();
});

function openModes() {
  render(
    <TooltipProvider>
      <EditorActions
        mode="page"
        availableModes={["page", "source"]}
        onModeChange={vi.fn()}
        onShowDetails={vi.fn()}
      />
    </TooltipProvider>,
  );
  fireEvent.click(screen.getByRole("combobox", { name: "Mode" }));
  return within(document.body);
}

describe("EditorActions", () => {
  it("loads the Source viewer when Source is pointed at, ahead of the pick", () => {
    const menu = openModes();
    fireEvent.pointerEnter(menu.getByRole("option", { name: "Page" }));
    expect(loadSourceViewer).not.toHaveBeenCalled();
    fireEvent.pointerEnter(menu.getByRole("option", { name: "Source" }));
    expect(loadSourceViewer).toHaveBeenCalledTimes(1);
  });

  it("loads the Source viewer when Source gets focus", () => {
    const menu = openModes();
    fireEvent.focus(menu.getByRole("option", { name: "Source" }));
    expect(loadSourceViewer).toHaveBeenCalled();
  });

  it("shows Grid and List in Contents, after the mode dropdown, and switches with them", () => {
    const onChange = vi.fn();
    render(
      <TooltipProvider>
        <EditorActions
          mode="contents"
          availableModes={["page", "contents"]}
          onModeChange={vi.fn()}
          onShowDetails={vi.fn()}
          layout={{ value: "grid", onChange }}
        />
      </TooltipProvider>,
    );
    const mode = screen.getByRole("combobox", { name: "Mode" });
    const grid = screen.getByRole("button", { name: "Grid" });
    expect(grid).toHaveAttribute("aria-pressed", "true");
    // The dropdown, then the switch, then the item's actions.
    expect(mode.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const more = screen.getByRole("button", { name: "More actions" });
    expect(grid.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(onChange).toHaveBeenCalledWith("list");
  });

  it("ends More actions with View hidden files in Contents, and not elsewhere", async () => {
    const more = async (mode: "contents" | "page") => {
      cleanup();
      render(
        <TooltipProvider>
          <EditorActions
            mode={mode}
            availableModes={[mode]}
            onModeChange={vi.fn()}
            onShowDetails={vi.fn()}
          />
        </TooltipProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: "More actions" }));
      await screen.findByRole("menu");
      return within(document.body);
    };
    await more("contents");
    const rows = [...document.querySelectorAll("[role^=menuitem]")];
    expect(rows.at(-1)).toHaveAccessibleName(/^View hidden files/);
    expect(rows.at(-1)).toHaveAttribute("role", "menuitemcheckbox");
    expect(
      (await more("page")).queryByRole("menuitemcheckbox", { name: /View hidden files/ }),
    ).toBeNull();
  });

  it("shows no Grid or List outside Contents", () => {
    render(
      <TooltipProvider>
        <EditorActions
          mode="page"
          availableModes={["page"]}
          onModeChange={vi.fn()}
          onShowDetails={vi.fn()}
        />
      </TooltipProvider>,
    );
    expect(screen.queryByRole("button", { name: "Grid" })).toBeNull();
  });
});
