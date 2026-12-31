import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { markRead, NEST_TOP } from "@/api/readings";
import { demoAnswers } from "@/demo/demo-answers";
import { demoItem } from "../../../../.storybook/demo-items";
import { WorkspaceContext, type WorkspaceContextValue } from "../workspace-context";
import { useMoveDropped } from "./use-move-dropped";

const queueRun = vi.hoisted(() => vi.fn());
vi.mock("../move/move-runs", () => ({ queueRun }));

const { nest } = demoAnswers;
const wrapper = ({ children }: { children: ReactNode }) => (
  <WorkspaceContext value={{ nest } as WorkspaceContextValue}>{children}</WorkspaceContext>
);

describe("useMoveDropped", () => {
  it("uses the item’s reading from drag start and the folder’s reading from the drop", () => {
    const item = markRead({ ...demoItem("resources/samples/notes.txt") }, "demo.1");
    const folder = markRead({ ...demoItem("resources") }, "demo.2");
    const onLanded = vi.fn();
    const { result } = renderHook(useMoveDropped, { wrapper });
    result.current({ item, folder, list: "pages", focused: true, copy: false }, onLanded);
    expect(queueRun).toHaveBeenLastCalledWith(nest.id, nest.displayName, {
      item,
      to: {
        folder: { path: "resources", seen: "demo.2", id: folder.id },
        name: "notes.txt",
      },
      rename: false,
      copy: false,
      dropped: { list: "pages", focused: true, onLanded },
    });

    // The root of a Nest can’t move, so it needs no reading.
    result.current(
      { item, folder: { ...folder, path: "." }, list: "explorer", focused: false, copy: false },
      onLanded,
    );
    expect(queueRun.mock.lastCall?.[2].to.folder).toBe(NEST_TOP);
  });

  it("uses the item’s reading for its own folder so a copy stays beside the original", () => {
    const item = markRead({ ...demoItem("resources/samples/notes.txt") }, "demo.1");
    const folder = markRead({ ...demoItem("resources/samples") }, "demo.2");
    const { result } = renderHook(useMoveDropped, { wrapper });
    result.current({ item, folder, list: "explorer", focused: false, copy: true }, vi.fn());
    expect(queueRun.mock.lastCall?.[2]).toMatchObject({
      to: { folder: { path: "resources/samples", seen: "demo.1" }, name: "notes.txt" },
      copy: true,
    });
  });
});
