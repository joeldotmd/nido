import type { ItemSummary } from "@nido/core/content-contract";
import type { MovePreview } from "@nido/core/move-review";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createNidoQueryClient } from "@/api/query-client";
import { NEST_TOP } from "@/api/readings";
import { toast, Toaster } from "@nido/ui";
import { server } from "@/test/msw-server";
import { demoItem } from "../../../../.storybook/demo-items";
import { useShownNest } from "../undo/shown-nest";
import {
  forgetMoveRuns,
  followRuns,
  queueRun,
  SLOW_PREVIEW_MS,
  useTakenNames,
  type Dropped,
  type Run,
} from "./move-runs";
import { MoveRuns } from "./MoveRuns";
import { movedHere } from "./moves-here";
import { WAITING_TOAST } from "./rename-toasts";

const save = vi.hoisted(() => ({ openPages: vi.fn(async () => false) }));
vi.mock("../page/save-open-pages", () => ({ saveOpenPages: save.openPages }));

const nestId = "nest-1";
const sample = demoItem("resources/samples/notes.txt");
const item = (name: string): ItemSummary => ({ ...sample, id: null, name, path: `in/${name}` });

/** Record API calls in order so tests can check when each preview, move, and undo starts. */
let asked: string[] = [];

/**
 * Keep each move running until `finish` receives its filename. Use `answers` to override the
 * preview for a particular file.
 */
function serveMoves(answers: Record<string, Partial<MovePreview>> = {}) {
  const previews = new Map<string, MovePreview>();
  const finished = new Set<string>();
  /** Prefix copy requests in `asked` so tests can tell them apart from move requests. */
  const routes = (route: "moves" | "copies", mark: string) => [
    http.post(`/v1/nests/:nestId/${route}`, async ({ request }) => {
      const { from, to } = (await request.json()) as { from: string; to: string };
      const name = from.slice(from.lastIndexOf("/") + 1);
      asked.push(`${mark}check ${name}`);
      const id = `${route}-${previews.size}-${name}`;
      previews.set(id, {
        id,
        from,
        to,
        state: "ready",
        review: { links: "", files: [], unfixed: [] },
        ...answers[name],
      } as MovePreview);
      return HttpResponse.json({ id }, { status: 202 });
    }),
    http.post(`/v1/nests/:nestId/${route}/:id/run`, ({ params }) => {
      const id = String(params.id);
      const name = id.slice(id.lastIndexOf("-") + 1);
      asked.push(`${mark}run ${name}`);
      const { from, to } = previews.get(id) ?? { from: `in/${name}`, to: `in/new-${name}` };
      previews.set(id, { id, from, to, state: "running", progress: null });
      return HttpResponse.json({ id }, { status: 202 });
    }),
    http.get(`/v1/nests/:nestId/${route}/:id`, ({ params }) => {
      const id = String(params.id);
      const shown = previews.get(id)!;
      const done = shown.state === "running" && finished.has(id.slice(id.lastIndexOf("-") + 1));
      const { from, to } = shown;
      return HttpResponse.json(
        done ? { id, from, to, state: "complete", warnings: [], unfixed: [] } : shown,
      );
    }),
  ];
  server.use(
    ...routes("moves", ""),
    ...routes("copies", "copy: "),
    http.post("/v1/nests/:nestId/undos", async ({ request }) => {
      asked.push("undo");
      return HttpResponse.json({ id: ((await request.json()) as { id: string }).id });
    }),
    http.get("/v1/nests/:nestId/undos/:id", ({ params }) =>
      HttpResponse.json({ id: params.id, state: "complete", undid: "", steps: [] }),
    ),
  );
  return { finish: (...names: string[]) => names.forEach((name) => finished.add(name)) };
}

function Nest({ id }: { id: string }) {
  useShownNest(id);
  return null;
}

/** Remount the Nest view on each switch, keeping `MoveRuns` and the toaster mounted. */
function openApp() {
  const client = createNidoQueryClient();
  const app = (id: string) => (
    <StrictMode>
      <QueryClientProvider client={client}>
        <Nest key={id} id={id} />
        <MoveRuns />
        <Toaster />
      </QueryClientProvider>
    </StrictMode>
  );
  const page = render(app(nestId));
  return { goTo: (id: string) => page.rerender(app(id)) };
}

const move = (name: string, more: Partial<Extract<Run, { rename: false }>> = {}) =>
  act(async () =>
    queueRun(nestId, "Personal", {
      item: item(name),
      to: { folder: { path: "out", seen: null }, name },
      rename: false,
      ...more,
    }),
  );
const rename = (name: string) =>
  act(async () =>
    queueRun(nestId, "Personal", {
      item: item(name),
      to: { folder: { path: "in", seen: null }, name: `new-${name}` },
      rename: true,
      place: "explorer",
      id: `checked-${name}`,
    }),
  );
const long = { timeout: 5000 };
const waitForAsked = (...all: string[]) => waitFor(() => expect(asked).toEqual(all), long);
const says = (text: string) => screen.findByRole("dialog", { name: text }, long);

afterEach(() => {
  act(() => toast.close());
  cleanup();
  forgetMoveRuns();
  asked = [];
  save.openPages.mockReset().mockResolvedValue(false);
  vi.useRealTimers();
});

describe("Queued moves, renames, and undos", () => {
  it("waits for the first move to finish before checking the second", async () => {
    const { finish } = serveMoves();
    openApp();
    await move("a.txt");
    await move("b.txt");
    await waitForAsked("check a.txt", "run a.txt");
    finish("a.txt", "b.txt");
    await waitForAsked("check a.txt", "run a.txt", "check b.txt", "run b.txt");
    await says("Moved in/a.txt to out/a.txt");
    await says("Moved in/b.txt to out/b.txt");
  });

  it("runs the second move even if Core blocks the first", async () => {
    const { finish } = serveMoves({
      "a.txt": {
        state: "blocked",
        conflicts: [{ code: "source-missing", message: "Gone." }],
      } as Partial<MovePreview>,
    });
    openApp();
    await move("a.txt");
    await move("b.txt");
    finish("b.txt");
    await waitForAsked("check a.txt", "check b.txt", "run b.txt");
  });

  it("runs the next move while a name conflict is unresolved", async () => {
    const { finish } = serveMoves({
      "a.txt": {
        state: "blocked",
        conflicts: [{ code: "target-exists", message: "Taken." }],
      } as Partial<MovePreview>,
    });
    openApp();
    await move("a.txt");
    await move("b.txt");
    finish("b.txt");
    await says("Moved in/b.txt to out/b.txt");
  });

  it("rechecks a rename after a queued move and reuses the preview when there’s no wait", async () => {
    const { finish } = serveMoves();
    openApp();
    await rename("first.txt");
    await waitForAsked("run first.txt");
    cleanup();
    forgetMoveRuns();
    asked = [];
    openApp();
    await move("a.txt");
    await rename("b.txt");
    finish("a.txt", "b.txt");
    await waitForAsked("check a.txt", "run a.txt", "check b.txt", "run b.txt");
  });

  it("rechecks a rename if an open page had unsaved edits", async () => {
    serveMoves();
    save.openPages.mockResolvedValue(true);
    openApp();
    await rename("b.txt");
    await waitForAsked("check b.txt", "run b.txt");
  });

  it("waits for saveOpenPages to finish before checking the move", async () => {
    serveMoves();
    let saved = (_: boolean) => {};
    save.openPages.mockImplementation(() => new Promise((resolve) => (saved = resolve)));
    openApp();
    await move("a.txt");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(asked).toEqual([]);
    await act(async () => saved(true));
    await waitForAsked("check a.txt", "run a.txt");
  });

  it("finishes the first move before Undo and waits for Undo before checking the next move", async () => {
    const { finish } = serveMoves();
    openApp();
    await move("a.txt");
    finish("a.txt");
    const message = await says("Moved in/a.txt to out/a.txt");
    asked = [];
    await move("b.txt");
    const [undo] = [...message.querySelectorAll("button")].filter(
      (button) => button.textContent === "Undo",
    );
    fireEvent.click(undo!);
    await move("c.txt");
    await waitForAsked("check b.txt", "run b.txt");
    finish("b.txt", "c.txt");
    await waitForAsked("check b.txt", "run b.txt", "undo", "check c.txt", "run c.txt");
  });

  it("shows a waiting message after a move has been queued for 5s", async () => {
    serveMoves();
    openApp();
    await move("a.txt");
    await waitForAsked("check a.txt", "run a.txt");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await move("b.txt");
    await act(() => vi.advanceTimersByTimeAsync(SLOW_PREVIEW_MS));
    vi.useRealTimers();
    await says(WAITING_TOAST);
  });
});

describe("Switching Nests during a move", () => {
  it("continues queued moves after a Nest switch and only shows results while their Nest is open", async () => {
    const { finish } = serveMoves();
    const app = openApp();
    await move("a.txt");
    await move("b.txt");
    await waitForAsked("check a.txt", "run a.txt");
    app.goTo("nest-2");
    finish("a.txt");
    await waitForAsked("check a.txt", "run a.txt", "check b.txt", "run b.txt");
    expect(screen.queryByRole("dialog")).toBeNull();
    app.goTo(nestId);
    finish("b.txt");
    await says("Moved in/b.txt to out/b.txt");
    expect(screen.queryByRole("dialog", { name: "Moved in/a.txt to out/a.txt" })).toBeNull();
  });
});

describe("Moving items by dragging them", () => {
  const dropped = (onLanded: Dropped["onLanded"]): Dropped => ({
    list: "explorer",
    focused: false,
    onLanded,
  });

  it("offers Undo and gives the open Nest the item’s new path", async () => {
    const { finish } = serveMoves();
    openApp();
    const onDone = vi.fn();
    const stop = followRuns(nestId, { onDone, onDropped: vi.fn(), onReplaced: vi.fn() });
    await move("a.txt", { dropped: dropped(vi.fn()) });
    finish("a.txt");
    expect((await says("Moved in/a.txt to out/a.txt")).textContent).toContain("Undo");
    expect(onDone.mock.calls.map(([, path]) => path)).toEqual(["out/a.txt"]);
    stop();
  });

  it("shows no toast when the item is already in the destination folder", async () => {
    const { finish } = serveMoves({ "a.txt": { to: "in/a.txt" } });
    openApp();
    const added = vi.spyOn(toast, "add");
    const onDone = vi.fn();
    const stop = followRuns(nestId, { onDone, onDropped: vi.fn(), onReplaced: vi.fn() });
    await move("a.txt", { to: { folder: NEST_TOP, name: "a.txt" }, dropped: dropped(vi.fn()) });
    finish("a.txt");
    await waitFor(() => expect(onDone).toHaveBeenCalled(), long);
    expect(added.mock.calls.filter(([shown]) => shown.actionProps || shown.title)).toEqual([]);
    added.mockRestore();
    stop();
  });
});

describe("Copying items by dragging them", () => {
  const copyTo = (to: string) => ({ "a.txt": { to } }) as Record<string, Partial<MovePreview>>;

  it("finishes the copy before starting the next move and reports the copy’s path on Undo and Redo", async () => {
    const { finish } = serveMoves(copyTo("in/a (2).txt"));
    openApp();
    await move("a.txt", { copy: true });
    await move("b.txt");
    await waitForAsked("copy: check a.txt", "copy: run a.txt");
    // An open page should keep showing the original after a copy.
    expect(movedHere(nestId, "in/a.txt", "in/a (2).txt")).toBe(false);
    finish("a.txt");
    const message = await says("Copied in/a.txt to in/a (2).txt");
    await waitForAsked("copy: check a.txt", "copy: run a.txt", "check b.txt", "run b.txt");
    finish("b.txt");
    await says("Moved in/b.txt to out/b.txt");
    fireEvent.click(within(message).getByRole("button", { name: "Undo" }));
    const undone = await says("Moved in/a (2).txt to trash");
    fireEvent.click(within(undone).getByRole("button", { name: "Redo" }));
    await says("Copied in/a.txt to in/a (2).txt");
  });

  it("keeps Undo for the first copy when you copy the same item again", async () => {
    const answers = copyTo("in/a (2).txt");
    const { finish } = serveMoves(answers);
    openApp();
    await move("a.txt", { copy: true });
    await waitForAsked("copy: check a.txt", "copy: run a.txt");
    answers["a.txt"] = { to: "in/a (3).txt" };
    await move("a.txt", { copy: true });
    finish("a.txt");
    await says("Copied in/a.txt to in/a (3).txt");
    const first = await says("Copied in/a.txt to in/a (2).txt");
    fireEvent.click(within(first).getByRole("button", { name: "Undo" }));
    await says("Moved in/a (2).txt to trash");
    const second = await says("Copied in/a.txt to in/a (3).txt");
    expect(within(second).getByRole("button", { name: "Undo" })).toBeDefined();
  });

  it("keeps Undo for the first copy while asking about the second copy’s name", async () => {
    const answers = copyTo("out/a.txt");
    const { finish } = serveMoves(answers);
    openApp();
    const { result } = renderHook(() => useTakenNames(nestId));
    await move("a.txt", { copy: true });
    finish("a.txt");
    await says("Copied in/a.txt to out/a.txt");
    answers["a.txt"] = {
      state: "blocked",
      conflicts: [{ code: "target-exists", message: "Taken.", path: "out/a.txt" }],
    } as Partial<MovePreview>;
    await move("a.txt", { copy: true });
    await waitFor(() => expect(result.current).toHaveLength(1), long);
    const first = await says("Copied in/a.txt to out/a.txt");
    expect(within(first).getByRole("button", { name: "Undo" })).toBeDefined();
  });

  it("waits for a name conflict to be resolved before running the copy", async () => {
    serveMoves({
      "a.txt": {
        state: "blocked",
        conflicts: [{ code: "target-exists", message: "Taken.", path: "out/a.txt" }],
      } as Partial<MovePreview>,
    });
    openApp();
    const { result } = renderHook(() => useTakenNames(nestId));
    await move("a.txt", { copy: true });
    await waitFor(() => expect(result.current).toHaveLength(1), long);
    expect(result.current[0]!.run.copy).toBe(true);
    expect(asked).toEqual(["copy: check a.txt"]);
  });
});
