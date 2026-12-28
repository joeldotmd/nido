import { compactId } from "@nido/core/addresses";
import type { MovePreview } from "@nido/core/move-review";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOVE_POLL_MS, moveKeys } from "@/api/move-queries";
import { toast } from "@nido/ui";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { firstPage, renderNido } from "@/test/render-nido";
import { demoItem } from "../../../../.storybook/demo-items";
import {
  blockedPreview,
  completePreview,
  moveId,
  planningPreview,
  progressAt,
  readyPreview,
  renameNotes,
  runningPreview,
} from "../../../../.storybook/move-previews";
import { SLOW_PREVIEW_TOAST } from "./rename-toasts";
import { forgetMoveRuns, SLOW_PREVIEW_MS } from "./move-runs";

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
const samples = `${nest}/d/samples-${compactId(demoItem("resources/samples").id ?? "")}`;

/** Answers the move API: each POST with the preview's ID, each GET with the next of `previews`. */
function answerMoves(...previews: MovePreview[]) {
  const started: unknown[] = [];
  let read = 0;
  server.use(
    http.post("/v1/nests/:nestId/moves", async ({ request }) => {
      started.push(await request.json());
      return HttpResponse.json({ id: moveId }, { status: 202 });
    }),
    http.get("/v1/nests/:nestId/moves/:id", () =>
      HttpResponse.json(previews[Math.min(read++, previews.length - 1)]),
    ),
  );
  return started;
}

/** Answers each run with `answer`, 202 by default, and counts the runs. */
function answerRuns(answer = () => HttpResponse.json({ id: moveId }, { status: 202 })) {
  const runs: unknown[] = [];
  server.use(
    http.post("/v1/nests/:nestId/moves/:id/run", async ({ request }) => {
      runs.push(await request.json());
      return answer();
    }),
  );
  return runs;
}

const nameField = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Name" });

/** Opens notes.txt's More actions menu on its card from the keyboard and picks Rename. */
async function openRename() {
  const page = renderNido(samples);
  // The first render draws the whole app, which can take over 4s on a busy runner. 10s, as
  // SourceMode.integration.test.tsx allows.
  const button = await screen.findByRole(
    "button",
    { name: "More actions for notes.txt" },
    { timeout: 10_000 },
  );
  button.focus();
  fireEvent.click(button);
  const rename = await screen.findByRole("menuitem", { name: "Rename" });
  fireEvent.keyDown(rename, { key: "Enter" });
  const field = await screen.findByRole<HTMLInputElement>("textbox", { name: "Name" });
  return { page, button, field };
}

/** Renames notes.txt to meeting-notes.txt from its card, with Enter. */
async function rename() {
  const opened = await openRename();
  fireEvent.change(opened.field, { target: { value: "meeting-notes.txt" } });
  fireEvent.keyDown(opened.field, { key: "Enter" });
  return opened;
}

const renamedToast = () => screen.findByText(/^Renamed/, {}, { timeout: 4000 });

/**
 * Moves the fake clock on one poll of the move at a time until `check` passes, so a test doesn't
 * wait out real seconds of polling. An answer still takes real time to arrive, longer on a busy
 * machine, so it gives up after 10 real seconds, not after a number of polls.
 */
async function afterPolls(check: () => void) {
  await vi.waitFor(
    async () => {
      try {
        check();
      } catch {
        await act(() => vi.advanceTimersByTimeAsync(MOVE_POLL_MS));
        check();
      }
    },
    { timeout: 10_000, interval: 20 },
  );
}

/** Waits until every request of `page` has its answer, however long that really takes. */
async function allAnswered({ queryClient }: ReturnType<typeof renderNido>) {
  await vi.waitFor(
    async () => {
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(queryClient.isFetching() + queryClient.isMutating()).toBe(0);
    },
    { timeout: 10_000, interval: 20 },
  );
}

beforeEach(() => stubElementSize());

afterEach(() => {
  cleanup();
  forgetMoveRuns();
  toast.close();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Rename", () => {
  it("turns the card's name into a field, with the name before its extension selected", async () => {
    await openRename();
    const field = nameField();
    expect(field).toHaveFocus();
    expect(field.value).toBe("notes.txt");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, "notes".length]);
    expect(screen.queryByRole("link", { name: "notes.txt" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Rename" })).toBeNull();
  });

  it("renames once on Enter, shows the progress in a toast, then that it's done", async () => {
    const started = answerMoves(
      planningPreview,
      readyPreview,
      runningPreview(progressAt("copying")),
      runningPreview(progressAt("copying")),
      runningPreview(progressAt("copying")),
      completePreview,
    );
    const runs = answerRuns();
    const { button, field } = await openRename();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(field, { target: { value: "meeting-notes.txt" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field).toHaveAttribute("readonly");

    // Ready, the field closes and focus goes back to the menu's button.
    await afterPolls(() => expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull());
    expect(button).toHaveFocus();
    await afterPolls(() => expect(screen.getByText("Copying: 1,200 of 6,000")).toBeDefined());
    expect(screen.getByRole("progressbar", { name: "Rename" })).toBeDefined();
    expect(screen.queryByText(/safe to close/)).toBeNull();
    expect(started).toEqual([
      {
        from: "resources/samples/notes.txt",
        fromSeen: "demo.0",
        to: "resources/samples/meeting-notes.txt",
        toSeen: "demo.0",
      },
    ]);
    expect(runs).toEqual([{ confirmed: true }]);

    await afterPolls(() =>
      expect(screen.getByText(/^Renamed/)).toHaveTextContent(
        "Renamed “notes.txt” to “meeting-notes.txt”",
      ),
    );
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("says it's done when some links had to be left", async () => {
    answerMoves(readyPreview, {
      ...completePreview,
      links: {
        links: "2 updated in 1 file",
        unfixed: [
          {
            path: "resources/reading-list.md",
            line: null,
            link: null,
            reason: "Changed during the move (1 link)",
          },
        ],
      },
    });
    answerRuns();
    await rename();
    expect(await renamedToast()).toHaveTextContent("Renamed “notes.txt” to “meeting-notes.txt”");
  });

  it("renames when the field loses focus to a click elsewhere", async () => {
    const started = answerMoves(readyPreview, completePreview);
    answerRuns();
    const { field } = await openRename();
    fireEvent.change(field, { target: { value: "meeting-notes.txt" } });
    fireEvent.blur(field);
    expect(await renamedToast()).toHaveTextContent("Renamed “notes.txt” to “meeting-notes.txt”");
    expect(started).toHaveLength(1);
  });

  it("does nothing for an unchanged name, and Escape puts the old name back", async () => {
    const started = answerMoves(readyPreview);
    const { button, field } = await openRename();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(button).toHaveFocus();

    fireEvent.click(button);
    fireEvent.keyDown(await screen.findByRole("menuitem", { name: "Rename" }), { key: "Enter" });
    const again = await screen.findByRole("textbox", { name: "Name" });
    fireEvent.change(again, { target: { value: "meeting-notes.txt" } });
    fireEvent.keyDown(again, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(screen.getByRole("link", { name: "notes.txt" })).toBeDefined();
    expect(button).toHaveFocus();
    expect(started).toEqual([]);
  });

  it("keeps the field while Core checks the name, and shows the toast after a while", async () => {
    answerMoves(planningPreview);
    const runs = answerRuns();
    const { field } = await openRename();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(field, { target: { value: "meeting-notes.txt" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(field).toHaveAttribute("readonly");
    expect(screen.queryByText(SLOW_PREVIEW_TOAST)).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(SLOW_PREVIEW_MS));
    expect(screen.getByText(SLOW_PREVIEW_TOAST)).toBeDefined();
    expect(runs).toEqual([]);
  });

  it("takes the toast away once Core answers", async () => {
    answerMoves(
      ...Array<MovePreview>(6).fill(planningPreview),
      blockedPreview("target-exists", "The target already exists."),
    );
    answerRuns();
    const { field } = await openRename();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(field, { target: { value: "meeting-notes.txt" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await act(() => vi.advanceTimersByTimeAsync(SLOW_PREVIEW_MS + 500));
    expect(screen.getByText(SLOW_PREVIEW_TOAST)).toBeDefined();

    // Well before the toast would time out on its own.
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(field).toHaveAttribute("aria-invalid", "true");
    // A closed toast is removed once its exit animation ends.
    await waitFor(() => expect(screen.queryByText(SLOW_PREVIEW_TOAST)).toBeNull(), {
      timeout: 1000,
    });
  });

  it("doesn't run a rename cancelled while Core checks it", async () => {
    answerMoves(planningPreview, readyPreview);
    const runs = answerRuns();
    const { page, field } = await openRename();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(field, { target: { value: "meeting-notes.txt" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    // Past the read that says it's ready, when an uncancelled rename would run. The next poll is
    // planned only once the last one is answered.
    for (let poll = 0; poll < 3; poll++) {
      await allAnswered(page);
      await act(() => vi.advanceTimersByTimeAsync(MOVE_POLL_MS));
    }
    await allAnswered(page);
    expect(runs).toEqual([]);
  });

  it("says under the field when the name is taken, and drops it once the name changes", async () => {
    answerMoves(blockedPreview("target-exists", "The target already exists."));
    const runs = answerRuns();
    const { field } = await rename();
    await waitFor(() => expect(field).toHaveAttribute("aria-invalid", "true"));
    expect(field).toHaveAccessibleDescription(
      /^An item named “meeting-notes\.txt” already exists in resources\/samples ?\. Choose a different name\.$/,
    );
    expect(field).not.toHaveAttribute("readonly");
    expect(field).toHaveFocus();
    expect(runs).toEqual([]);

    fireEvent.change(field, { target: { value: "meeting-notes-2.txt" } });
    expect(field).toHaveAttribute("aria-invalid", "false");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("won't rename to a name with a slash, and says why under the field", async () => {
    const started = answerMoves(readyPreview);
    const { field } = await openRename();
    fireEvent.change(field, { target: { value: "notes/meeting-notes.txt" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("A name can't contain /.");
    expect(field).toHaveAccessibleDescription(/^A name can't contain \/ ?\.$/);
    expect(started).toEqual([]);
  });

  it("says when the API no longer has the rename's preview, and starts again on Enter", async () => {
    const started = answerMoves(readyPreview);
    server.use(
      http.get("/v1/nests/:nestId/moves/:id", () =>
        HttpResponse.json(
          { error: { code: "move-not-found", message: "No move with that ID." } },
          { status: 404 },
        ),
      ),
    );
    const { field } = await rename();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The rename took too long to start. Try again.",
    );
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(started).toHaveLength(2));
  });

  it("keeps following the rename through a lost connection, then says it's done", async () => {
    // Simulate one failed read and both retries before the rename completes.
    const reads: (MovePreview | "lost")[] = [
      readyPreview,
      runningPreview(progressAt("copying")),
      runningPreview(progressAt("copying")),
      "lost",
      "lost",
      "lost",
      completePreview,
    ];
    let read = 0;
    server.use(
      http.post("/v1/nests/:nestId/moves", () =>
        HttpResponse.json({ id: moveId }, { status: 202 }),
      ),
      http.get("/v1/nests/:nestId/moves/:id", () => {
        const next = reads[Math.min(read++, reads.length - 1)];
        // The dev proxy's answer while the API is down.
        return next === "lost" ? new HttpResponse(null, { status: 503 }) : HttpResponse.json(next);
      }),
    );
    answerRuns();
    const { page, field } = await openRename();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(field, { target: { value: "meeting-notes.txt" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await afterPolls(() => expect(screen.getByText("Copying: 1,200 of 6,000")).toBeDefined());

    await afterPolls(() => expect(read).toBe(6));
    expect(screen.getByText("Copying: 1,200 of 6,000")).toBeDefined();

    // Once the API is back, the page's connection notice loads every query on screen again.
    await act(() => page.queryClient.refetchQueries({ type: "active" }));
    expect(await renamedToast()).toHaveTextContent("Renamed “notes.txt” to “meeting-notes.txt”");
  });

  it("says in a toast when the rename stopped after the field closed", async () => {
    answerMoves(readyPreview, runningPreview(null), {
      ...renameNotes,
      id: moveId,
      state: "interrupted",
      recovery: "rolled-back",
      message: "the disk is full.",
    });
    answerRuns();
    const { field } = await openRename();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(field, { target: { value: "meeting-notes.txt" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await afterPolls(() =>
      expect(screen.getByText("The disk is full. The rename was undone.")).toBeDefined(),
    );
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
  });

  it("says in a toast why it can't follow the rename any more, and stops reading it", async () => {
    // The run, then a read the API fails, with its two retries.
    const reads: (MovePreview | "failed")[] = [readyPreview, runningPreview(null), "failed"];
    let read = 0;
    server.use(
      http.post("/v1/nests/:nestId/moves", () =>
        HttpResponse.json({ id: moveId }, { status: 202 }),
      ),
      http.get("/v1/nests/:nestId/moves/:id", () => {
        const next = reads[Math.min(read++, reads.length - 1)];
        return next === "failed"
          ? HttpResponse.json(
              { error: { code: "internal", message: "The move's record can't be read." } },
              { status: 500 },
            )
          : HttpResponse.json(next);
      }),
    );
    answerRuns();
    const { page, field } = await openRename();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.change(field, { target: { value: "meeting-notes.txt" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await afterPolls(() =>
      expect(screen.getByText(/^The move's record/)).toHaveTextContent(
        "The move's record can't be read.",
      ),
    );
    const move = page.queryClient
      .getQueryCache()
      .find({ queryKey: moveKeys.move(demoAnswers.nest.id, moveId) });
    expect(move?.getObserversCount() ?? 0).toBe(0);
  });

  it("says in a toast when another move is running", async () => {
    answerMoves(readyPreview);
    const runs = answerRuns(() =>
      HttpResponse.json(
        {
          error: {
            code: "move-running",
            message: "Unable to move: another move is running in this Nest.",
          },
        },
        { status: 409 },
      ),
    );
    await rename();
    expect((await screen.findByText(/^Another move/, {}, { timeout: 3000 })).textContent).toBe(
      "Another move is running in this Nest.",
    );
    expect(runs).toHaveLength(1);
  });

  it("renames the card that has keyboard focus on F2", async () => {
    renderNido(samples);
    const card = await screen.findByRole("link", { name: "notes.txt" }, firstPage);
    card.focus();
    fireEvent.keyDown(card, { key: "F2" });
    expect(await screen.findByRole("textbox", { name: "Name" })).toHaveFocus();
  });

  it("renames a sidebar entry on the second click of a double-click", async () => {
    const page = renderNido(samples);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    const entry = await within(explorer).findByRole("button", { name: "samples" });
    const path = page.state.location.pathname;
    fireEvent.click(entry, { detail: 1 });
    fireEvent.click(entry, { detail: 2 });
    fireEvent.doubleClick(entry, { detail: 2 });
    const field = await within(explorer).findByRole<HTMLInputElement>("textbox", { name: "Name" });
    expect(field).toHaveFocus();
    expect(field.value).toBe("samples");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, "samples".length]);
    expect(page.state.location.pathname).toBe(path);

    fireEvent.keyDown(field, { key: "Escape" });
    expect(within(explorer).queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(entry).toHaveFocus();
  });

  it("renames a sidebar entry on a double-tap", async () => {
    renderNido(samples);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    const entry = await within(explorer).findByRole("button", { name: "samples" });
    const tap = { pointerType: "touch", clientX: 20, clientY: 10 };
    fireEvent.pointerUp(entry, { ...tap, timeStamp: 1000 });
    expect(within(explorer).queryByRole("textbox", { name: "Name" })).toBeNull();
    fireEvent.pointerUp(entry, { ...tap, timeStamp: 1200 });
    expect(await within(explorer).findByRole("textbox", { name: "Name" })).toHaveFocus();
  });

  it("folds the breadcrumb's folders into its path menu while its field is open", async () => {
    renderNido(samples);
    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" });
    const crumb = await within(crumbs).findByText("samples", { selector: "[aria-current]" });
    expect(within(crumbs).getByRole("link", { name: "resources" })).toBeInTheDocument();
    fireEvent.doubleClick(crumb);
    const field = await within(crumbs).findByRole("textbox", { name: "Name" });
    expect(within(crumbs).queryByRole("link", { name: "resources" })).toBeNull();
    expect(within(crumbs).getByRole("button", { name: "Show path" })).toBeInTheDocument();

    fireEvent.keyDown(field, { key: "Escape" });
    expect(within(crumbs).getByRole("link", { name: "resources" })).toBeInTheDocument();
  });

  it("renames the open item from its breadcrumb, and from the toolbar's More actions", async () => {
    const started = answerMoves(readyPreview, completePreview);
    answerRuns();
    renderNido(samples);
    const crumbs = await screen.findByRole("navigation", { name: "Breadcrumb" });
    const crumb = await within(crumbs).findByText("samples", { selector: "[aria-current]" });
    fireEvent.doubleClick(crumb);
    const field = await within(crumbs).findByRole("textbox", { name: "Name" });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(crumb).toHaveFocus();

    const more = screen.getByRole("button", { name: "More actions" });
    fireEvent.click(more);
    fireEvent.keyDown(await screen.findByRole("menuitem", { name: "Rename" }), { key: "Enter" });
    const again = await within(crumbs).findByRole("textbox", { name: "Name" });
    expect(again).toHaveFocus();
    fireEvent.change(again, { target: { value: "examples" } });
    fireEvent.keyDown(again, { key: "Enter" });
    expect(await renamedToast()).toHaveTextContent("Renamed “notes.txt” to “meeting-notes.txt”");
    expect(started).toEqual([
      { from: "resources/samples", fromSeen: "demo.0", to: "resources/examples", toSeen: "demo.0" },
    ]);
  });
});
