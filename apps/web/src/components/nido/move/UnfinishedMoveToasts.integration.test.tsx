import { compactId } from "@nido/core/addresses";
import type { MovePreview, UnfinishedTransfers } from "@nido/core/move-review";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "@nido/ui";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { demoItem } from "../../../../.storybook/demo-items";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";
import {
  completePreview,
  moveId,
  readyPreview,
  runningPreview,
  progressAt,
} from "../../../../.storybook/move-previews";
import {
  listOf,
  runningAt,
  stoppedCopying,
  stoppedMove,
  stoppedRename,
  unreadableRecord,
} from "../../../../.storybook/unfinished-transfers";
import { forgetMoveRuns } from "./move-runs";

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
const samples = `${nest}/d/samples-${compactId(demoItem("resources/samples").id ?? "")}`;

/**
 * Answers the unfinished list with `answers.list` as it is at each read, and each press with
 * `answers.press`, 202 by default.
 */
function answerTransfers(list: UnfinishedTransfers) {
  const answers = {
    list,
    press: () => HttpResponse.json({ id: moveId }, { status: 202 }) as Response,
  };
  const presses: string[] = [];
  server.use(
    http.get("/v1/nests/:nestId/transfers", () => HttpResponse.json(answers.list)),
    http.post("/v1/nests/:nestId/transfers/:id/recover", ({ params }) => {
      presses.push(String(params.id));
      return answers.press();
    }),
  );
  return { answers, presses };
}

const toasts = () => within(document.body).queryAllByRole("dialog");
const findToast = (text: string) =>
  waitFor(() => {
    const found = toasts().find((shown) => shown.textContent?.includes(text));
    if (!found) throw new Error(`No toast says ${text}.`);
    return found;
  }, firstPage);

/** Base UI hides a toast's Close from screen readers until the toasts are expanded or focused. */
const closeButton = (shown: HTMLElement) => {
  const found = shown.querySelector<HTMLElement>('[data-slot="toast-close"]');
  if (!found) throw new Error("The toast has no Close.");
  return found;
};

beforeEach(() => stubElementSize());

afterEach(() => {
  cleanup();
  forgetMoveRuns();
  toast.close();
  localStorage.clear();
  vi.restoreAllMocks();
});

// The first page a test opens loads the whole app.
describe("Unfinished moves", firstPageTest, () => {
  it("finishes a stopped move from its toast, showing the progress, then the result", async () => {
    const { answers, presses } = answerTransfers(listOf([stoppedMove]));
    renderNido(nest);
    const stopped = await findToast(
      "The move from resources/samples/notes.txt to archive/notes.txt didn't finish.",
    );
    expect(within(stopped).getByText("archive/notes.txt").tagName).toBe("CODE");
    answers.list = listOf([runningAt(stoppedMove, "updating-links")]);
    fireEvent.click(within(stopped).getByRole("button", { name: "Finish move" }));

    const running = await findToast(
      "Finishing the move from resources/samples/notes.txt to archive/notes.txt",
    );
    expect(presses).toEqual([moveId]);
    await waitFor(() => expect(running).toHaveTextContent("Updating links: 40 of 132 files"));
    expect(within(running).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "66");
    expect(running).not.toHaveTextContent("safe to close");
    expect(running.querySelector("p div, p p")).toBeNull();
    expect(within(running).queryByRole("button", { name: "Finish move" })).toBeNull();

    answers.list = listOf([]);
    await findToast("Moved resources/samples/notes.txt to archive/notes.txt");
    expect(toasts()).toHaveLength(1);
  });

  it("cleans up a move that stopped while copying", async () => {
    const { answers } = answerTransfers(listOf([stoppedCopying]));
    renderNido(nest);
    const stopped = await findToast(
      "stopped before copying finished. The original is still in place.",
    );
    answers.list = listOf([runningAt(stoppedCopying, "copying")]);
    fireEvent.click(within(stopped).getByRole("button", { name: "Remove incomplete copy" }));
    const running = await findToast("Removing the incomplete copy at archive/notes.txt");
    // The stopped move's step isn't the clean-up's.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(running).not.toHaveTextContent("Copying");
    expect(within(running).getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
    answers.list = listOf([]);
    await findToast("Move canceled. The original is still at resources/samples/notes.txt.");
  });

  it("says how a press went when the move ends before the list is read again", async () => {
    const other = { ...stoppedCopying, id: "01a20f24-0424-7463-81c1-6c258427eba2" };
    const { answers } = answerTransfers(listOf([stoppedMove, other]));
    renderNido(nest);
    const finish = await findToast("didn't finish.");
    answers.list = listOf([other]);
    fireEvent.click(within(finish).getByRole("button", { name: "Finish move" }));
    await findToast("Moved resources/samples/notes.txt to archive/notes.txt");
    expect(document.body).not.toHaveTextContent("didn't finish.");

    const cleanUp = await findToast("stopped before copying finished.");
    answers.list = listOf([]);
    fireEvent.click(within(cleanUp).getByRole("button", { name: "Remove incomplete copy" }));
    await findToast("Move canceled. The original is still at resources/samples/notes.txt.");
  });

  it("shows why a finish didn't work, with the button to try again", async () => {
    const { answers, presses } = answerTransfers(listOf([stoppedMove]));
    renderNido(nest);
    const stopped = await findToast("didn't finish.");
    answers.list = listOf([
      {
        ...stoppedMove,
        error: { code: "transfer-interrupted", message: "Full.", systemCode: "ENOSPC" },
      },
    ]);
    fireEvent.click(within(stopped).getByRole("button", { name: "Finish move" }));
    const failed = await findToast("The disk is full.");
    expect(failed).toHaveTextContent("didn't finish.");
    fireEvent.click(within(failed).getByRole("button", { name: "Finish move" }));
    await waitFor(() => expect(presses).toHaveLength(2));
  });

  it("says another move is running, and says nothing for one already finished", async () => {
    const { answers } = answerTransfers(listOf([stoppedMove]));
    answers.press = () =>
      HttpResponse.json(
        {
          error: {
            code: "move-running",
            message: "Unable to move: another move is running in this Nest.",
          },
        },
        { status: 409 },
      );
    renderNido(nest);
    let stopped = await findToast("didn't finish.");
    fireEvent.click(within(stopped).getByRole("button", { name: "Finish move" }));
    stopped = await findToast("Another move is running in this Nest.");

    answers.press = () =>
      HttpResponse.json({ error: { code: "transfer-not-found" } }, { status: 404 });
    answers.list = listOf([]);
    fireEvent.click(within(stopped).getByRole("button", { name: "Finish move" }));
    await waitFor(() => expect(toasts()).toHaveLength(0));
  });

  it("shows a move running from before the reload, with its progress", async () => {
    const { answers } = answerTransfers(listOf([runningAt(stoppedMove, "copying")]));
    server.use(
      http.get("/v1/nests/:nestId/moves/:id", () =>
        HttpResponse.json({ ...completePreview, to: "archive/notes.txt" } satisfies MovePreview),
      ),
    );
    renderNido(nest);
    const running = await findToast("Moving resources/samples/notes.txt to archive/notes.txt");
    expect(running).toHaveTextContent("Copying: 1,200 of 6,000");
    answers.list = listOf([]);
    await findToast("Moved resources/samples/notes.txt to archive/notes.txt");
  });

  it("reports a completed copy after the page reloads mid-copy", async () => {
    const copy = { ...stoppedMove, operation: "copy" as const };
    const { answers } = answerTransfers(listOf([runningAt(copy, "copying")]));
    server.use(
      http.get("/v1/nests/:nestId/copies/:id", () =>
        HttpResponse.json({ ...completePreview, to: "archive/notes.txt" } satisfies MovePreview),
      ),
    );
    renderNido(nest);
    await findToast("Copying resources/samples/notes.txt to archive/notes.txt");
    answers.list = listOf([]);
    await findToast("Copied resources/samples/notes.txt to archive/notes.txt");
  });

  it("says how a move from before the reload ended under StrictMode, which mounts twice", async () => {
    configure({ reactStrictMode: true });
    try {
      const { answers } = answerTransfers(listOf([runningAt(stoppedMove, "copying")]));
      server.use(
        http.get("/v1/nests/:nestId/moves/:id", () =>
          HttpResponse.json({
            ...completePreview,
            to: "archive/notes.txt",
          } satisfies MovePreview),
        ),
      );
      renderNido(nest);
      await findToast("Moving resources/samples/notes.txt to archive/notes.txt");
      answers.list = listOf([]);
      await findToast("Moved resources/samples/notes.txt to archive/notes.txt");
    } finally {
      configure({ reactStrictMode: false });
    }
  });

  it("shows a record that can't be read again on coming back to its Nest, under StrictMode", async () => {
    configure({ reactStrictMode: true });
    try {
      answerTransfers(listOf([], [unreadableRecord]));
      const router = renderNido(nest);
      await findToast("appears to be incomplete.");
      await act(() =>
        router.navigate({ to: `/n/Work-${compactId("01900000-0000-7000-8000-0000000000aa")}` }),
      );
      await screen.findByText("This Home has no Nest with this address.");
      await waitFor(() => expect(toasts()).toHaveLength(0));
      await act(() => router.navigate({ to: nest }));
      await findToast("appears to be incomplete.");
    } finally {
      configure({ reactStrictMode: false });
    }
  });

  it("takes a move's toast away on leaving its Nest, and says nothing when it ends after", async () => {
    const { answers } = answerTransfers(listOf([runningAt(stoppedMove, "copying")]));
    let answerEnd = () => {};
    const asked = vi.fn();
    server.use(
      http.get("/v1/nests/:nestId/moves/:id", async () => {
        asked();
        await new Promise<void>((resolve) => {
          answerEnd = resolve;
        });
        return HttpResponse.json({
          ...completePreview,
          to: "archive/notes.txt",
        } satisfies MovePreview);
      }),
    );
    const router = renderNido(nest);
    await findToast("Moving resources/samples/notes.txt to archive/notes.txt");
    answers.list = listOf([]);
    await waitFor(() => expect(asked).toHaveBeenCalled(), firstPage);
    // A Nest this Home doesn't have: the page leaves the Nest for a not-found page.
    await act(() =>
      router.navigate({ to: `/n/Work-${compactId("01900000-0000-7000-8000-0000000000aa")}` }),
    );
    await screen.findByText("This Home has no Nest with this address.");
    await waitFor(() => expect(toasts()).toHaveLength(0));
    answerEnd();
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(toasts()).toHaveLength(0);
  });

  it("offers Finish move for a move running from before the reload that stops", async () => {
    const { answers } = answerTransfers(listOf([runningAt(stoppedMove, "removing-source")]));
    renderNido(nest);
    await findToast("Moving resources/samples/notes.txt");
    answers.list = listOf([stoppedMove]);
    const stopped = await findToast("didn't finish.");
    expect(within(stopped).getByRole("button", { name: "Finish move" })).toBeDefined();
  });

  it("shows a record that can't be read, with no button but Close", async () => {
    answerTransfers(listOf([], [unreadableRecord]));
    renderNido(nest);
    const shown = await findToast(
      "The transfer record at .nido/transactions/transfers/0f6b1d7e-7a43-4a55-9c1e-1c2b3d4e5f61.json appears to be incomplete.",
    );
    expect(Array.from(shown.querySelectorAll("button"), (button) => button.textContent)).toEqual([
      "Close",
    ]);
  });

  it("keeps a closed toast closed until the next page load", async () => {
    const { answers } = answerTransfers(listOf([stoppedMove]));
    const page = renderNido(nest);
    const stopped = await findToast("didn't finish.");
    fireEvent.click(closeButton(stopped));
    await waitFor(() => expect(toasts()).toHaveLength(0));
    // Read again, as after a reconnect: still closed.
    answers.list = listOf([{ ...stoppedMove }]);
    await act(() => page.queryClient.invalidateQueries());
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(toasts()).toHaveLength(0);

    cleanup();
    renderNido(nest);
    await findToast("didn't finish.");
  });

  it("shows no toast for a rename this page runs, while it runs or once it's done", async () => {
    const { answers } = answerTransfers(listOf([]));
    let read = 0;
    const previews: MovePreview[] = [
      readyPreview,
      runningPreview(progressAt("copying")),
      runningPreview(progressAt("copying")),
      runningPreview(progressAt("copying")),
      completePreview,
    ];
    server.use(
      http.post("/v1/nests/:nestId/moves", () =>
        HttpResponse.json({ id: moveId }, { status: 202 }),
      ),
      http.get("/v1/nests/:nestId/moves/:id", () =>
        HttpResponse.json(previews[Math.min(read++, previews.length - 1)]),
      ),
      http.post("/v1/nests/:nestId/moves/:id/run", () => {
        answers.list = listOf([runningAt(stoppedRename, "copying")]);
        return HttpResponse.json({ id: moveId }, { status: 202 });
      }),
    );
    renderNido(samples);
    const more = await screen.findByRole(
      "button",
      { name: "More actions for notes.txt" },
      firstPage,
    );
    more.focus();
    fireEvent.click(more);
    fireEvent.keyDown(await screen.findByRole("menuitem", { name: "Rename" }), { key: "Enter" });
    const field = await screen.findByRole("textbox", { name: "Name" });
    fireEvent.change(field, { target: { value: "meeting-notes.txt" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await screen.findByText("Copying: 1,200 of 6,000", {}, { timeout: 10_000 });
    expect(document.body).not.toHaveTextContent("Renaming");

    // Done, while the list read before the end still says it's running.
    await screen.findByText(/^Renamed/, {}, { timeout: 4000 });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(answers.list.transfers).toHaveLength(1);
    expect(document.body).not.toHaveTextContent("Renaming");
    expect(toasts()).toHaveLength(1);
  });
});
