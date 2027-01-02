import { compactId } from "@nido/core/addresses";
import type { ItemDetails } from "@nido/core/content-contract";
import type { MovePreview } from "@nido/core/move-review";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moveKeys } from "@/api/move-queries";
import { toast } from "@nido/ui";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { renderNido } from "@/test/render-nido";
import { demoItem } from "../../../../.storybook/demo-items";
import {
  blockedPreview,
  completePreview,
  moveId,
  moveNotes,
  planningPreview,
  progressAt,
  readyPreview,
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

const button = (dialog: HTMLElement, name: string) => within(dialog).getByRole("button", { name });

beforeEach(() => stubElementSize());

afterEach(() => {
  cleanup();
  forgetMoveRuns();
  toast.close();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Opens `name`'s More actions menu from the keyboard and picks Move. */
async function openMove(address = samples, name = "notes.txt", menu = `More actions for ${name}`) {
  const page = renderNido(address);
  // The first render draws the whole app, which can take over 5s on a busy runner: 10s, as Rename's
  // tests allow.
  const button = await screen.findByRole("button", { name: menu }, { timeout: 10_000 });
  button.focus();
  fireEvent.click(button);
  const move = await screen.findByRole("menuitem", { name: "Move" });
  fireEvent.keyDown(move, { key: "Enter" });
  const dialog = await screen.findByRole("dialog", { name: "Move" });
  return {
    page,
    button,
    dialog,
    destination: within(dialog).getByRole("list", { name: "Destination" }),
    field: within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Name" }),
  };
}

/** Moving notes.txt up to `resources`, as the API answers it. */
const moved = <T extends MovePreview>(preview: T): T => ({ ...preview, ...moveNotes });
/**
 * Send the reading for `notes.txt` with the source path and the picker’s reading with the
 * destination.
 */
const sent = { from: moveNotes.from, fromSeen: "demo.0", to: moveNotes.to, toSeen: "demo.0" };

describe("Move", () => {
  it("opens with the item's folder picked and focused, and Move off until another is picked", async () => {
    const { dialog, destination, field } = await openMove();
    const samplesRow = await within(destination).findByRole("button", { name: "samples" });
    expect(samplesRow).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(samplesRow).toHaveFocus());
    // The folders above it are open; it has no folders inside, so it has no arrow.
    expect(within(destination).getByRole("button", { name: "resources contents" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(destination).queryByRole("button", { name: "samples contents" })).toBeNull();
    expect(field).toHaveValue("notes.txt");
    expect(button(dialog, "Move")).toBeDisabled();

    fireEvent.click(within(destination).getByRole("button", { name: "resources" }));
    expect(button(dialog, "Move")).toBeEnabled();
    fireEvent.click(samplesRow);
    expect(button(dialog, "Move")).toBeDisabled();
    // A new name in the same folder is a move too.
    fireEvent.change(field, { target: { value: "meeting-notes.txt" } });
    expect(button(dialog, "Move")).toBeEnabled();
  });

  it("disables Move while results from the previous search are still visible", async () => {
    const started = answerMoves(moved(planningPreview));
    const { dialog } = await openMove();
    const search = within(dialog).getByRole("textbox", { name: "Search pages and folders" });
    fireEvent.change(search, { target: { value: "notes" } });
    await within(dialog).findByRole("listbox", { name: "Destination" });
    await waitFor(() => expect(button(dialog, "Move")).toBeEnabled());
    // Previous results stay visible, but Move waits for the current search.
    fireEvent.change(search, { target: { value: "health" } });
    expect(within(dialog).getAllByRole("option").length).toBeGreaterThan(1);
    expect(button(dialog, "Move")).toBeDisabled();
    await waitFor(() => expect(button(dialog, "Move")).toBeEnabled());
    expect(within(dialog).getAllByRole("option")).toHaveLength(1);
    fireEvent.click(button(dialog, "Move"));
    await waitFor(() =>
      expect(started).toEqual([
        expect.objectContaining({ to: "areas/health/notes.txt", toSeen: "demo.0" }),
      ]),
    );
  });

  it("keeps Move disabled if a previous result is selected and the new search finds no matches", async () => {
    server.use(
      http.get("/v1/nests/:nestId/items/search", ({ request }) =>
        new URL(request.url).searchParams.get("name") === "trib"
          ? HttpResponse.json({ items: [], truncated: false })
          : undefined,
      ),
    );
    const { dialog } = await openMove();
    const search = within(dialog).getByRole("textbox", { name: "Search pages and folders" });
    fireEvent.change(search, { target: { value: "notes" } });
    const list = await within(dialog).findByRole("listbox", { name: "Destination" });
    fireEvent.click(within(list).getAllByRole("option")[1]!);
    expect(button(dialog, "Move")).toBeEnabled();
    fireEvent.change(search, { target: { value: "trib" } });
    expect(button(dialog, "Move")).toBeDisabled();
    // While the new search runs, click a previous result and press the down arrow.
    fireEvent.click(within(dialog).getAllByRole("option")[1]!);
    expect(button(dialog, "Move")).toBeDisabled();
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(button(dialog, "Move")).toBeDisabled();
    await within(dialog).findByText("No matches");
    expect(button(dialog, "Move")).toBeDisabled();
  });

  it("closes as Move is pressed, moves to the picked folder at once, then shows the toast", async () => {
    const started = answerMoves(
      moved(planningPreview),
      moved(readyPreview),
      moved(runningPreview(progressAt("copying"))),
      moved(completePreview),
    );
    const runs = answerRuns();
    const { dialog, destination } = await openMove();
    fireEvent.click(await within(destination).findByRole("button", { name: "resources" }));
    fireEvent.click(button(dialog, "Move"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Move" })).toBeNull());
    await waitFor(() =>
      expect(started).toEqual([
        {
          from: "resources/samples/notes.txt",
          fromSeen: "demo.0",
          to: "resources/notes.txt",
          toSeen: "demo.0",
        },
      ]),
    );

    const toastTitle = await screen.findByText(/^Moved/, {}, { timeout: 3000 });
    expect(toastTitle).toHaveTextContent(
      "Moved resources/samples/notes.txt to resources/notes.txt",
    );
    expect(within(toastTitle).getByText("resources/notes.txt").tagName).toBe("CODE");
    expect(runs).toEqual([{ confirmed: true }]);
    expect(screen.queryByRole("dialog", { name: "Move" })).toBeNull();
  });

  it("shows a slow move's progress in the toast", async () => {
    answerMoves(
      moved(readyPreview),
      moved(runningPreview(progressAt("copying"))),
      moved(runningPreview(progressAt("copying"))),
      moved(runningPreview(progressAt("copying"))),
      moved(completePreview),
    );
    answerRuns();
    const { dialog, destination } = await openMove();
    fireEvent.click(await within(destination).findByRole("button", { name: "resources" }));
    fireEvent.click(button(dialog, "Move"));
    expect(await screen.findByText("Copying: 1,200 of 6,000", {}, { timeout: 4000 })).toBeDefined();
    expect(screen.getByRole("progressbar", { name: "Move" })).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Move" })).toBeNull();

    expect(await screen.findByText(/^Moved/, {}, { timeout: 4000 })).toHaveTextContent(
      "Moved resources/samples/notes.txt to resources/notes.txt",
    );
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("shows the toast for a slow check while closed, and stays closed", async () => {
    answerMoves(moved(planningPreview));
    const runs = answerRuns();
    const { dialog, destination } = await openMove();
    fireEvent.click(await within(destination).findByRole("button", { name: "resources" }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(button(dialog, "Move"));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.queryByRole("dialog", { name: "Move" })).toBeNull();
    expect(screen.queryByText(SLOW_PREVIEW_TOAST)).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(SLOW_PREVIEW_MS));
    expect(screen.getByText(SLOW_PREVIEW_TOAST)).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Move" })).toBeNull();
    expect(runs).toEqual([]);
  });

  it("moves to the Nest's top", async () => {
    const started = answerMoves(planningPreview);
    const { dialog, destination } = await openMove();
    const [top] = within(destination).getAllByRole("button", { pressed: false });
    expect(top).toHaveTextContent(demoAnswers.nest.displayName);
    fireEvent.click(top!);
    fireEvent.click(button(dialog, "Move"));
    await waitFor(() =>
      expect(started).toEqual([
        { from: "resources/samples/notes.txt", fromSeen: "demo.0", to: "notes.txt" },
      ]),
    );
  });

  describe("when the folder has an item with that name", () => {
    const taken = moved(blockedPreview("target-exists", "The target already exists."));
    const answeredId = "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";

    /**
     * Answers the move API. The first preview is blocked by the taken name. The one started with
     * the answer gets its own ID, and each read of it returns the next of `previews`.
     */
    function answerTakenThen(...previews: MovePreview[]) {
      const started: unknown[] = [];
      let read = 0;
      server.use(
        http.post("/v1/nests/:nestId/moves", async ({ request }) => {
          started.push(await request.json());
          const id = started.length === 1 ? moveId : answeredId;
          return HttpResponse.json({ id }, { status: 202 });
        }),
        http.get("/v1/nests/:nestId/moves/:id", ({ params }) =>
          HttpResponse.json(
            params.id === moveId
              ? taken
              : { ...previews[Math.min(read++, previews.length - 1)], id: answeredId },
          ),
        ),
      );
      return started;
    }

    /** Answers the run of the preview started with the answer. */
    const answerRun = () =>
      answerRuns(() => HttpResponse.json({ id: answeredId }, { status: 202 }));

    /**
     * Moves notes.txt to `resources`, where the API says the name is taken. Returns the question
     * and the More actions button the move started from, to check where focus goes back.
     */
    async function moveOntoTakenName() {
      const opened = await openMove();
      const { dialog, destination } = opened;
      fireEvent.click(await within(destination).findByRole("button", { name: "resources" }));
      fireEvent.click(button(dialog, "Move"));
      const question = await screen.findByRole(
        "dialog",
        { name: "Name already taken" },
        { timeout: 3000 },
      );
      return { question, menuButton: opened.button };
    }

    it("asks Keep both, Replace or Cancel, with Cancel last and focused", async () => {
      answerTakenThen();
      const runs = answerRuns();
      const { question } = await moveOntoTakenName();
      expect(screen.queryByRole("dialog", { name: "Move" })).toBeNull();
      expect(question).toHaveTextContent(
        "An item named “notes.txt” already exists in resources. Replace moves the existing item to trash.",
      );
      expect(within(question).getByText("resources").tagName).toBe("CODE");
      expect(
        within(question)
          .getAllByRole("button")
          .map((one) => one.textContent),
      ).toEqual(["Keep both", "Replace", "Cancel"]);
      await waitFor(() => expect(button(question, "Cancel")).toHaveFocus());
      expect(screen.queryByText(/^A file or folder named/)).toBeNull();
      expect(runs).toEqual([]);
    });

    it("moves nothing and says nothing on Cancel, and gives focus back to the item", async () => {
      const started = answerTakenThen();
      const runs = answerRuns();
      const { question, menuButton } = await moveOntoTakenName();
      fireEvent.click(button(question, "Cancel"));
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "Name already taken" })).toBeNull(),
      );
      await waitFor(() => expect(menuButton).toHaveFocus());
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(started).toHaveLength(1);
      expect(runs).toEqual([]);
      expect(screen.queryByText(/^(Moved|Unable)/)).toBeNull();
    });

    it("moves to “name (2)” on Keep both", async () => {
      const kept = { ...moveNotes, to: "resources/notes (2).txt" };
      const started = answerTakenThen(
        { ...readyPreview, ...kept },
        { ...completePreview, ...kept },
      );
      const runs = answerRun();
      fireEvent.click(button((await moveOntoTakenName()).question, "Keep both"));
      expect(await screen.findByText(/^Moved/, {}, { timeout: 3000 })).toHaveTextContent(
        "Moved resources/samples/notes.txt to resources/notes (2).txt",
      );
      expect(started).toEqual([{ ...sent }, { ...sent, ifTaken: "keep-both" }]);
      expect(runs).toEqual([{ confirmed: true }]);
      expect(screen.queryByText(/to trash$/)).toBeNull();
    });

    it("asks again if a different item has the name when the user chooses Replace", async () => {
      const started: unknown[] = [];
      const runs: unknown[] = [];
      server.use(
        http.post("/v1/nests/:nestId/moves", async ({ request }) => {
          started.push(await request.json());
          return HttpResponse.json({ id: `preview-${started.length}` }, { status: 202 });
        }),
        http.get("/v1/nests/:nestId/moves/:id", ({ params }) => {
          const answer = params.id === "preview-3" ? moved(readyPreview) : taken;
          const headers = { "nido-move-count": `now.${String(params.id).at(-1)}` };
          return HttpResponse.json({ ...answer, id: params.id }, { headers });
        }),
        http.post("/v1/nests/:nestId/moves/:id/run", ({ params }) => {
          runs.push(params.id);
          return HttpResponse.json({ id: params.id }, { status: 202 });
        }),
      );
      const { question } = await moveOntoTakenName();
      fireEvent.click(button(question, "Replace"));
      await waitFor(() => expect(started).toHaveLength(2), { timeout: 3000 });
      await waitFor(() => expect(question).not.toBeInTheDocument(), { timeout: 3000 });
      const again = await screen.findByRole(
        "dialog",
        { name: "Name already taken" },
        { timeout: 3000 },
      );
      expect(runs).toEqual([]);
      fireEvent.click(button(again, "Replace"));
      await waitFor(() => expect(runs).toEqual(["preview-3"]), { timeout: 3000 });
      const replace = { ...sent, ifTaken: "replace", taken: "resources/notes.txt" };
      expect(started).toEqual([
        sent,
        { ...replace, takenSeen: "now.1" },
        { ...replace, takenSeen: "now.2" },
      ]);
    });

    it("offers one Undo for both items after a move with Replace", async () => {
      const replaced = {
        id: "4b0f2c1e-9d7a-4c3b-8e5f-6a7b8c9d0e1f",
        name: "notes.txt",
        kind: "file",
        path: "resources/notes.txt",
      } as const;
      const started = answerTakenThen(moved(readyPreview), { ...moved(completePreview), replaced });
      answerRun();
      const undos: unknown[] = [];
      server.use(
        http.post("/v1/nests/:nestId/undos", async ({ request }) => {
          undos.push(await request.json());
          return HttpResponse.json({ id: "undo-1" }, { status: 202 });
        }),
        http.get("/v1/nests/:nestId/undos/:id", () =>
          HttpResponse.json({ id: "undo-1", state: "complete", undid: answeredId, steps: [] }),
        ),
      );
      fireEvent.click(button((await moveOntoTakenName()).question, "Replace"));
      // Toasts are dialogs: find each message by its whole text.
      const findMessage = (text: string) =>
        waitFor(
          () => {
            const found = screen
              .queryAllByRole("dialog")
              .find((shown) => shown.textContent?.includes(text));
            if (!found) throw new Error(`No message says ${text}.`);
            return found;
          },
          { timeout: 3000 },
        );
      const move = await findMessage("Moved resources/samples/notes.txt to resources/notes.txt");
      expect(started.at(-1)).toEqual({ ...sent, ifTaken: "replace" });
      const trashed = await findMessage("Moved resources/notes.txt to trash");
      expect(within(trashed).queryByRole("button", { name: "Undo" })).toBeNull();
      fireEvent.click(within(move).getByRole("button", { name: "Undo" }));
      await findMessage("Moved resources/notes.txt to resources/samples/notes.txt");
      expect(undos).toEqual([{ changeId: answeredId, id: expect.any(String) }]);
      await waitFor(() => expect(screen.queryByText(/to trash$/)).toBeNull());
    });

    it("keeps Undo on the replaced item’s message when the move stops", async () => {
      const replaced = {
        id: "4b0f2c1e-9d7a-4c3b-8e5f-6a7b8c9d0e1f",
        name: "notes.txt",
        kind: "file",
        path: "resources/notes.txt",
      } as const;
      answerTakenThen(moved(readyPreview), {
        id: moveId,
        ...moveNotes,
        state: "interrupted",
        recovery: "rolled-back",
        message: "The disk is full.",
        replaced,
      });
      answerRun();
      fireEvent.click(button((await moveOntoTakenName()).question, "Replace"));
      await waitFor(() => expect(screen.getByText(/to trash$/)).toBeDefined(), { timeout: 3000 });
      expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
    });
  });

  it("omits Undo when the path stays the same", async () => {
    const same = { from: moveNotes.from, to: moveNotes.from };
    answerMoves({ ...readyPreview, ...same }, { ...completePreview, ...same });
    answerRuns();
    const { dialog, destination } = await openMove();
    fireEvent.click(await within(destination).findByRole("button", { name: "resources" }));
    fireEvent.click(button(dialog, "Move"));
    await screen.findByText(/^Moved/, {}, { timeout: 3000 });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("says in the toast when a folder can't go inside itself", async () => {
    answerMoves({
      id: moveId,
      from: "resources/samples",
      to: "resources/samples/samples",
      state: "blocked",
      conflicts: [
        {
          code: "source-target-overlap",
          message: "The target is inside the source.",
          path: "resources/samples/samples",
        },
      ],
    });
    const { dialog, destination } = await openMove(
      `${nest}/d/resources-${compactId(demoItem("resources").id ?? "")}`,
      "samples",
    );
    fireEvent.click(await within(destination).findByRole("button", { name: "inbox" }));
    fireEvent.click(button(dialog, "Move"));
    expect(
      await screen.findByText("A folder can't be moved into itself.", {}, { timeout: 3000 }),
    ).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Move" })).toBeNull();
  });

  it("says in the toast when another move is running", async () => {
    answerMoves(moved(readyPreview));
    answerRuns(() =>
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
    const { dialog, destination } = await openMove();
    fireEvent.click(await within(destination).findByRole("button", { name: "resources" }));
    fireEvent.click(button(dialog, "Move"));
    expect(
      await screen.findByText("Another move is running in this Nest.", {}, { timeout: 3000 }),
    ).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Move" })).toBeNull();
  });

  it("says in the toast when the move stops once it has started", async () => {
    answerMoves(moved(readyPreview), moved(runningPreview(progressAt("copying"))), {
      ...moveNotes,
      id: moveId,
      state: "blocked",
      conflicts: [{ code: "stale-target", message: "The target changed.", path: moveNotes.to }],
    });
    answerRuns();
    const { dialog, destination } = await openMove();
    fireEvent.click(await within(destination).findByRole("button", { name: "resources" }));
    fireEvent.click(button(dialog, "Move"));
    expect(await screen.findByText(/has changed on disk/, {}, { timeout: 3000 })).toHaveTextContent(
      "resources/notes.txt has changed on disk. Try again.",
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.queryByRole("dialog", { name: "Move" })).toBeNull();
  });

  it("shows only its own toast when it moves the open item", async () => {
    const png = demoAnswers.byPath["resources/samples/sample.png"]!;
    const to = "resources/sample.png";
    answerMoves(
      { ...readyPreview, from: png.path, to },
      { ...completePreview, from: png.path, to },
    );
    answerRuns();
    const { page, dialog, destination } = await openMove(
      `${nest}/f/sample-png-${compactId(png.id!)}`,
      "sample.png",
      "More actions",
    );
    fireEvent.click(await within(destination).findByRole("button", { name: "resources" }));
    fireEvent.click(button(dialog, "Move"));
    expect(await screen.findByText(/^Moved/, {}, { timeout: 3000 })).toHaveTextContent(
      `Moved ${png.path} to ${to}`,
    );

    // The Nest's change reaches the page: the item is read again, now in `resources`.
    const details: ItemDetails = {
      ...demoAnswers.byId[png.id!]!,
      summary: { ...png, path: to },
      ancestorPaths: ["resources"],
    };
    server.use(http.get(`/v1/items/${png.id}`, () => HttpResponse.json(details)));
    await act(() => page.queryClient.invalidateQueries());
    await waitFor(() => expect(screen.getByRole("link", { name: "resources" })).toBeDefined());
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.queryByText(/^Moved from/)).toBeNull();
    expect(screen.getByText(/^Moved/)).toHaveTextContent(`Moved ${png.path} to ${to}`);
  });

  it("still says when the open item is moved elsewhere after its own move stopped", async () => {
    const png = demoAnswers.byPath["resources/samples/sample.png"]!;
    const to = "resources/sample.png";
    answerMoves({ ...readyPreview, from: png.path, to });
    answerRuns(() =>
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
    const { page, dialog, destination } = await openMove(
      `${nest}/f/sample-png-${compactId(png.id!)}`,
      "sample.png",
      "More actions",
    );
    fireEvent.click(await within(destination).findByRole("button", { name: "resources" }));
    fireEvent.click(button(dialog, "Move"));
    expect(
      await screen.findByText("Another move is running in this Nest.", {}, { timeout: 3000 }),
    ).toBeDefined();
    act(() => toast.close());

    // The same move, made somewhere else, reaches the page.
    const details: ItemDetails = {
      ...demoAnswers.byId[png.id!]!,
      summary: { ...png, path: to },
      ancestorPaths: ["resources"],
    };
    server.use(http.get(`/v1/items/${png.id}`, () => HttpResponse.json(details)));
    await act(() => page.queryClient.invalidateQueries());
    expect(await screen.findByText(/^Moved from/, {}, { timeout: 3000 })).toBeDefined();
  });
});
