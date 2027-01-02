import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { markRead, NEST_TOP } from "@/api/readings";
import { demoAnswers } from "@/demo/demo-answers";
import { demoItem } from "../../../../.storybook/demo-items";
import { WorkspaceContext, type WorkspaceContextValue } from "../workspace-context";
import { useMoveDropped } from "./use-move-dropped";

const { queueRun, onDropped, moveSeveral } = vi.hoisted(() => ({
  queueRun: vi.fn(),
  onDropped: vi.fn(),
  moveSeveral: vi.fn(),
}));
vi.mock("../move/move-runs", () => ({ queueRun, runEnds: () => ({ onDropped }) }));
vi.mock("../several/run-several", () => ({ moveSeveral }));

const { nest } = demoAnswers;
const client = new QueryClient();
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>
    <WorkspaceContext value={{ nest } as WorkspaceContextValue}>{children}</WorkspaceContext>
  </QueryClientProvider>
);

describe("useMoveDropped", () => {
  it("uses the item’s reading from drag start and the folder’s reading from the drop", () => {
    const item = markRead({ ...demoItem("resources/samples/notes.txt") }, "demo.1");
    const folder = markRead({ ...demoItem("resources") }, "demo.2");
    const onLanded = vi.fn();
    const { result } = renderHook(useMoveDropped, { wrapper });
    result.current(
      { item, items: [item], folder, list: "pages", focused: true, copy: false },
      onLanded,
    );
    expect(queueRun).toHaveBeenLastCalledWith(nest.id, nest.displayName, {
      item,
      to: {
        folder: { path: "resources", seen: "demo.2", id: folder.id },
        name: "notes.txt",
      },
      rename: false,
      copy: false,
      dropped: { list: "pages", focused: true, onLanded: expect.any(Function) },
    });
    queueRun.mock.lastCall?.[2].dropped.onLanded("resources/notes.txt");
    expect(onLanded).toHaveBeenCalledWith(["resources/notes.txt"]);

    // The root of a Nest can’t move, so it needs no reading.
    result.current(
      {
        item,
        items: [item],
        folder: { ...folder, path: "." },
        list: "explorer",
        focused: false,
        copy: false,
      },
      onLanded,
    );
    expect(queueRun.mock.lastCall?.[2].to.folder).toBe(NEST_TOP);
  });

  it("uses the item’s `seen` value for both paths when copying into the same folder", () => {
    const item = markRead({ ...demoItem("resources/samples/notes.txt") }, "demo.1");
    const folder = markRead({ ...demoItem("resources/samples") }, "demo.2");
    const { result } = renderHook(useMoveDropped, { wrapper });
    result.current(
      { item, items: [item], folder, list: "explorer", focused: false, copy: true },
      vi.fn(),
    );
    expect(queueRun.mock.lastCall?.[2]).toMatchObject({
      to: { folder: { path: "resources/samples", seen: "demo.1" }, name: "notes.txt" },
      copy: true,
    });
  });

  it("skips items already in the destination on a move and includes them on a copy", async () => {
    const folder = demoItem("resources");
    const inside = demoItem("resources/samples/notes.txt");
    const [item, parent, there] = [
      demoItem("inbox/quick-note.md"),
      demoItem("resources/samples"),
      demoItem("resources/syntax-tour"),
    ];
    const onLanded = vi.fn();
    moveSeveral.mockResolvedValue(
      new Map([
        ["archive", "resources/archive"],
        [item.path, "resources/quick-note.md"],
      ]),
    );
    const { result } = renderHook(useMoveDropped, { wrapper });
    const items = [demoItem("archive"), item, there];
    result.current({ item, items, folder, list: "pages", focused: true, copy: false }, onLanded);
    // The page already in the folder stays there.
    expect(moveSeveral.mock.lastCall?.[2]).toEqual([demoItem("archive"), item]);
    await waitFor(() => expect(onDropped).toHaveBeenCalled());
    const [dropped, path] = onDropped.mock.lastCall!;
    expect([dropped.focused, dropped.list, path]).toEqual([
      true,
      "pages",
      "resources/quick-note.md",
    ]);
    dropped.onLanded(path);
    expect(onLanded).toHaveBeenCalledWith(["resources/archive", "resources/quick-note.md"]);

    // Include the page already in the destination. The selected folder already includes the selected
    // file, so skip the separate file copy.
    result.current(
      {
        item,
        items: [item, parent, inside, there],
        folder,
        list: "pages",
        focused: false,
        copy: true,
      },
      onLanded,
    );
    expect(moveSeveral.mock.lastCall?.[2]).toEqual([item, parent, there]);
    expect(moveSeveral.mock.lastCall?.[5]).toBe(true);
  });
});
