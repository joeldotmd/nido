import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { demoItem } from "../../../../.storybook/demo-items";
import {
  canRename,
  isNestTop,
  RenamingContext,
  useFocusAfterRename,
  type RenameState,
} from "./move-actions";

function Entry({ path }: { path: string }) {
  const focusRef = useFocusAfterRename(path, "explorer");
  return (
    <a ref={focusRef} href="#entry">
      {path}
    </a>
  );
}

function Sidebar({ follow, shown }: { follow: RenameState["follow"]; shown: boolean }) {
  return (
    <RenamingContext value={{ editing: null, follow }}>
      {shown ? <Entry path="resources/meeting-notes.md" /> : null}
    </RenamingContext>
  );
}

afterEach(cleanup);

describe("isNestTop", () => {
  it("is the Nest's top only, which Rename, Move and Move to trash all leave out", () => {
    expect(isNestTop(demoItem("."))).toBe(true);
    expect(isNestTop(demoItem("resources"))).toBe(false);
    expect(canRename(demoItem("."))).toBe(false);
    expect(canRename(demoItem("resources"))).toBe(true);
  });
});

describe("useFocusAfterRename", () => {
  it("focuses the renamed item when it's drawn again, but not when it's drawn later on", () => {
    const follow = { path: "resources/meeting-notes.md", place: "explorer" } as const;
    const { rerender } = render(<Sidebar follow={follow} shown />);
    const entry = screen.getByRole("link");
    expect(entry).toHaveFocus();

    entry.blur();
    rerender(<Sidebar follow={follow} shown={false} />);
    rerender(<Sidebar follow={follow} shown />);
    expect(screen.getByRole("link")).not.toHaveFocus();
  });
});
