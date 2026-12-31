import { QueryClient } from "@tanstack/react-query";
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
import { afterEach, describe, expect, it, vi } from "vitest";
import { Toaster, toast } from "@nido/ui";
import { compactId } from "@nido/core/addresses";
import { apiConnection } from "@/api/api-connection";
import { useMovesFollowed } from "@/api/followed-moves";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";
import { demoItem } from "../../../../.storybook/demo-items";
import { besideLine, forgetLine, inLine, isChanging } from "../move/change-line";
import { movedHere } from "../move/moves-here";
import {
  showChecking,
  showMoved,
  showProgress,
  showRenamed,
  showStopped,
} from "../move/rename-toasts";
import { joinChanges } from "./join-changes";
import { useShownNest } from "./shown-nest";
import { forgetPresses, pressUndoKey } from "./undo-keys";
import { forgetSteps, newestStep, recordChange, removeStep, UNDO_STEPS } from "./undo-list";
import { undoingText, type UndoLabel } from "./undo-sentences";
import { showUndoable, undoChange, type UndoableChange } from "./undo-toast";

const nestId = "nest-1";
const move = { from: "in/a.txt", to: "out/a.txt" };
const change: UndoableChange = {
  nestId,
  changeId: "move-1",
  toastId: "moved-a",
  text: "Moved `in/a.txt` to `out/a.txt`",
  undoneText: "Moved `out/a.txt` to `in/a.txt`",
  original: { kind: "move", ...move, nestName: "Personal" },
};
const forward = "Moved in/a.txt to out/a.txt";
const backward = "Moved out/a.txt to in/a.txt";

type Read = () => Response;
const complete = (id: string) => () =>
  HttpResponse.json({ id, state: "complete", undid: "", steps: [] });
const running =
  (id: string, moveId: string | null = null) =>
  () =>
    HttpResponse.json({ id, state: "running", moveId });
const failed = (code: string, message?: string) => () =>
  HttpResponse.json({ id: "undo-1", state: "failed", error: { code, message } });

/**
 * Echo the client’s ID for each undo. Serve the status responses in `reads` in order, then report
 * completion.
 */
function serveUndos(...reads: Read[]) {
  const sent: { changeId: string; id: string }[] = [];
  let read = 0;
  server.use(
    http.post("/v1/nests/:nestId/undos", async ({ request }) => {
      const body = (await request.json()) as { changeId: string; id: string };
      sent.push(body);
      return HttpResponse.json({ id: body.id }, { status: 202 });
    }),
    http.get("/v1/nests/:nestId/undos/:id", ({ params }) => {
      const answer = reads[read++];
      return answer ? answer() : complete(String(params.id))();
    }),
  );
  return sent;
}

const UUID_V7 = /^[\da-f]{8}-[\da-f]{4}-7[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const client = new QueryClient();
const messages = () => within(document.body).queryAllByRole("dialog");
const findMessage = (text: string) =>
  waitFor(
    () => {
      const found = messages().find((shown) => shown.textContent?.includes(text));
      if (!found) throw new Error(`No message says ${text}.`);
      return found;
    },
    { timeout: 4000 },
  );
const button = (shown: HTMLElement, name: string) => within(shown).getByRole("button", { name });

/** Show the move message and click Undo. */
async function pressUndo(shown: Partial<UndoableChange> = {}) {
  render(<Toaster />);
  act(() => showUndoable(client, { ...change, ...shown }));
  fireEvent.click(button(await findMessage(forward), "Undo"));
}

afterEach(() => {
  act(() => toast.close());
  act(() => apiConnection.report("live"));
  cleanup();
  forgetLine();
  forgetSteps();
  forgetPresses();
  vi.restoreAllMocks();
});

describe("Undo and Redo in a toast", () => {
  it("uses the undo ID to redo the original change", async () => {
    const sent = serveUndos();
    const refresh = vi.spyOn(client, "invalidateQueries");
    await pressUndo();
    const undone = await findMessage(backward);
    expect(messages()).toHaveLength(1);
    expect(refresh).toHaveBeenCalledWith({ queryKey: ["nest", nestId] });

    fireEvent.click(button(undone, "Redo"));
    expect(button(await findMessage(forward), "Undo")).toBeDefined();
    expect(sent.map(({ changeId }) => changeId)).toEqual(["move-1", sent[0]!.id]);
    for (const { id } of sent) expect(id).toMatch(UUID_V7);
    expect(sent[0]!.id).not.toBe(sent[1]!.id);
  });

  it("sends one request for repeated clicks and ignores a second click on Redo", async () => {
    const sent = serveUndos();
    render(<Toaster />);
    act(() => showUndoable(client, change));
    const undo = button(await findMessage(forward), "Undo");
    fireEvent.click(undo, { detail: 1 });
    fireEvent.click(undo, { detail: 1 });
    fireEvent.click(button(await findMessage(backward), "Redo"), { detail: 2 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent).toHaveLength(1);
    expect(messages()).toHaveLength(1);
  });

  it("dismisses the replaced item’s trash message after Undo", async () => {
    serveUndos();
    render(<Toaster />);
    act(() => void toast.add({ id: "trashed-b", title: "Moved b to trash", timeout: 0 }));
    act(() => showUndoable(client, { ...change, replacedToastId: "trashed-b" }));
    fireEvent.click(button(await findMessage(forward), "Undo"));
    await findMessage(backward);
    await waitFor(() => expect(messages()).toHaveLength(1));
  });

  it("explains why Undo failed and removes the action button", async () => {
    serveUndos(failed("changed", "Unable to undo: `a.txt` has changed."));
    await pressUndo();
    const refused = await findMessage(
      "Undo failed“a.txt” couldn’t be moved back to in because some files have changed since the move.",
    );
    expect(refused).not.toHaveTextContent(forward);
    expect(within(refused).queryByRole("button", { name: /Undo|Redo/ })).toBeNull();
  });

  it("shows Core’s reason for a refusal", async () => {
    serveUndos(failed("refused", "Unable to undo: `in` isn't there anymore."));
    await pressUndo();
    const refused = await findMessage(
      "“a.txt” couldn’t be moved back to in because in isn't there",
    );
    expect(refused).not.toHaveTextContent(forward);
  });

  it("shows the command that finishes an earlier undo as code", async () => {
    const error = { code: "unfinished", cause: "earlier-undo" };
    serveUndos(() => HttpResponse.json({ id: "undo-1", state: "failed", error }));
    await pressUndo();
    const said = await findMessage(
      "Couldn’t move “a.txt” backAn earlier undo didn’t finish. Run nido recover, then try again.",
    );
    expect(within(said).getByText("nido recover").tagName).toBe("CODE");
  });

  it("shows progress in the same toast after 1s", async () => {
    serveUndos(...Array<Read>(6).fill(running("undo-1")));
    await pressUndo();
    const slow = await findMessage(undoingText("Undo"));
    expect(messages()).toHaveLength(1);
    expect(within(slow).queryByRole("button", { name: "Undo" })).toBeNull();
    expect(button(await findMessage(backward), "Redo")).toBeDefined();
    expect(messages()).toHaveLength(1);
  });

  it("tracks the move ID only while the undo runs", async () => {
    let end = false;
    serveUndos(...Array<Read>(20).fill(() => (end ? complete : running)("undo-1", "move-2")()));
    const moves = renderHook(() => useMovesFollowed(nestId));
    await pressUndo();
    await waitFor(() => expect(moves.result.current).toBe("move-2"));
    end = true;
    await findMessage(backward);
    expect(moves.result.current).toBe("");
  });
});

describe("Lost contact with the undo API", () => {
  it("retries the status check without resending the undo request", async () => {
    const sent = serveUndos(() => HttpResponse.error(), running("undo-1"));
    await pressUndo();
    await findMessage(backward);
    expect(sent).toHaveLength(1);
  });

  it("checks the client’s undo ID without resending the request when the first response is lost", async () => {
    let asked = 0;
    let id = "";
    server.use(
      http.post("/v1/nests/:nestId/undos", async ({ request }) => {
        asked += 1;
        ({ id } = (await request.json()) as { id: string });
        return HttpResponse.error();
      }),
      http.get("/v1/nests/:nestId/undos/:id", ({ params, request }) => {
        expect(params.id).toBe(id);
        const query = new URL(request.url).searchParams;
        expect(query.get("waitedMs")).toMatch(/^\d+$/);
        expect(query.get("changeId")).toBe(change.changeId);
        return complete(id)();
      }),
    );
    await pressUndo();
    expect(button(await findMessage(backward), "Redo")).toBeDefined();
    expect(asked).toBe(1);
  });

  it.each([
    [
      "never arrived",
      "undo-not-received",
      "Undo failed“a.txt” couldn’t be moved back to in because the connection dropped before the request reached the server.",
    ],
    [
      "has no result",
      "undo-not-found",
      "The app couldn’t tell if Undo workedThe connection dropped, so check in and out to see if “a.txt” moved back.",
    ],
  ])("hides Redo and refreshes the Nest when the undo %s", async (_, code, text) => {
    server.use(
      http.post("/v1/nests/:nestId/undos", () => HttpResponse.error()),
      http.get("/v1/nests/:nestId/undos/:id", () =>
        HttpResponse.json({ error: { code } }, { status: 404 }),
      ),
    );
    const refresh = vi.spyOn(client, "invalidateQueries");
    await pressUndo();
    const said = await findMessage(text);
    expect(within(said).queryByRole("button", { name: /Undo|Redo/ })).toBeNull();
    expect(refresh).toHaveBeenCalledWith({ queryKey: ["nest", nestId] });
  });
});

describe("Item location after an interrupted or unconfirmed undo", () => {
  const item = { in: "nest", path: change.original.kind === "move" ? change.original.to : "" };

  it("shows that the item stayed in its folder when the move back stopped partway", async () => {
    serveUndos(() =>
      HttpResponse.json({
        id: "undo-1",
        state: "failed",
        error: { code: "incomplete" },
        places: { item },
      }),
    );
    await pressUndo();
    await findMessage(
      "Undo failed“a.txt” is still in out because the move back to in stopped partway.",
    );
  });

  it("shows the item’s location without claiming that Undo succeeded or failed", async () => {
    server.use(
      http.post("/v1/nests/:nestId/undos", () => HttpResponse.error()),
      http.get("/v1/nests/:nestId/undos/:id", () =>
        HttpResponse.json({ error: { code: "undo-not-found", places: { item } } }, { status: 404 }),
      ),
    );
    await pressUndo();
    await findMessage("The app couldn’t tell if Undo worked“a.txt” is still in out.");
  });
});

describe("While Undo waits for the server", () => {
  const waiting =
    "Undo is waiting for the serverWhen the app reconnects, it’ll check whether “a.txt” moved back to in.";
  /** Call the returned function to let the next status check succeed. */
  function away(answer: () => Response = () => HttpResponse.error()) {
    let back = false;
    server.use(
      http.post("/v1/nests/:nestId/undos", () => answer()),
      http.get("/v1/nests/:nestId/undos/:id", ({ params }) =>
        back ? complete(String(params.id))() : answer(),
      ),
    );
    return () => (back = true);
  }

  it("replaces the offline message with the result and Redo after reconnecting", async () => {
    const reconnect = away();
    await pressUndo();
    const lost = await findMessage(
      "The connection dropped during UndoOnce you’re back online, the app will check whether “a.txt” moved back to in.",
    );
    expect(within(lost).queryByRole("button", { name: /Undo|Redo/ })).toBeNull();
    reconnect();
    expect(button(await findMessage(backward), "Redo")).toBeDefined();
    expect(messages()).toHaveLength(1);
  });

  it("reports an unreachable server when the proxy returns 502", async () => {
    const reconnect = away(() => new HttpResponse(null, { status: 502 }));
    await pressUndo();
    await findMessage(waiting);
    // Let polling finish so the next test doesn’t receive this undo’s status checks.
    reconnect();
    await findMessage(backward);
  });

  it("avoids reporting a new disconnect when the app was already offline", async () => {
    const reconnect = away();
    act(() => apiConnection.report("unreachable"));
    await pressUndo();
    await findMessage(waiting);
    // Let polling finish so the next test doesn’t receive this undo’s status checks.
    reconnect();
    await findMessage(backward);
  });

  it("shows the result after reconnecting even if the person closed the offline message", async () => {
    const reconnect = away();
    await pressUndo();
    const lost = await findMessage("The connection dropped");
    // Base UI hides Close from screen readers until the toast area has focus.
    fireEvent.click(lost.querySelector("[data-slot=toast-close]")!);
    await waitFor(() => expect(messages()).toHaveLength(0));
    reconnect();
    await findMessage(backward);
  });
});

describe("Undo while the API is unreachable", () => {
  it(
    "keeps the page and status message visible and refreshes the Nest when the API reconnects",
    firstPageTest,
    async () => {
      stubElementSize();
      const { id, displayName } = demoAnswers.nest;
      const folder = compactId(demoItem("resources/samples").id ?? "");
      const { queryClient } = renderNido(`/n/${displayName}-${compactId(id)}/d/samples-${folder}`);
      const card = { name: "More actions for notes.txt" };
      await screen.findByRole("button", card, firstPage);
      const allAnswered = () => waitFor(() => expect(queryClient.isFetching()).toBe(0), firstPage);
      await allAnswered();
      act(() => showUndoable(queryClient, { ...change, nestId: id }));
      server.use(http.all("*", () => HttpResponse.error()));
      fireEvent.click(button(await findMessage(forward), "Undo"));
      const lost = await findMessage("The connection dropped during Undo");
      expect(lost).not.toHaveTextContent(forward);
      // Give an immediate refresh time to fail before checking that the page is still visible.
      await new Promise((resolve) => setTimeout(resolve, 200));
      await allAnswered();
      expect(screen.getByRole("button", card)).toBeInTheDocument();
      expect(lost).toBeInTheDocument();

      server.resetHandlers();
      const read: string[] = [];
      server.events.on("request:start", ({ request }) => {
        read.push(new URL(request.url).pathname);
      });
      server.use(http.get("/v1/nests/:nestId/undos/:id", () => complete("undo-1")()));
      act(() => apiConnection.report("live"));
      await findMessage(backward);
      await waitFor(() => expect(read).toContain(`/v1/nests/${id}`));
      await allAnswered();
      expect(screen.getByRole("button", card)).toBeInTheDocument();
      server.events.removeAllListeners();
    },
  );
});

describe("Switching Nests", () => {
  function Nest({ id }: { id: string }) {
    useShownNest(id);
    return null;
  }
  /** Remount the Nest on each switch and keep the same toaster, as the app does. */
  const app = (id: string) => (
    <>
      <Nest key={id} id={id} />
      <Toaster />
    </>
  );

  it("hides the result when the user switches Nests after clicking Undo", async () => {
    let ended = false;
    serveUndos(...Array<Read>(7).fill(running("undo-1")), () => {
      ended = true;
      return complete("undo-1")();
    });
    const page = render(app(nestId));
    act(() => showUndoable(client, change));
    fireEvent.click(button(await findMessage(forward), "Undo"));
    await findMessage(undoingText("Undo"));
    page.rerender(app("nest-2"));
    await waitFor(() => expect(messages()).toHaveLength(0));
    await waitFor(() => expect(ended).toBe(true), { timeout: 4000 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(messages()).toHaveLength(0);
  });

  it("shows the result in the new Nest when Undo targets a change in the previous Nest", async () => {
    let url = "";
    serveUndos(running("undo-1"));
    server.events.on("request:start", ({ request }) => {
      if (request.method === "POST") url = new URL(request.url).pathname;
    });
    const page = render(app(nestId));
    act(() => showUndoable(client, change));
    page.rerender(app("nest-2"));
    fireEvent.click(button(await findMessage(forward), "Undo"));
    expect(button(await findMessage(backward), "Redo")).toBeDefined();
    expect(url).toBe(`/v1/nests/${nestId}/undos`);
    server.events.removeAllListeners();
  });
});

describe("Keyboard Undo and Redo", () => {
  const numbered = (index: number): UndoableChange => ({
    ...change,
    changeId: `move-${index}`,
    toastId: `moved-${index}`,
  });
  const press = (label: UndoLabel, target: EventTarget = document.body) =>
    pressUndoKey(client, nestId, label, target);
  const newest = (label: UndoLabel) => newestStep(nestId, label)?.changeId;

  it("undoes changes newest first and redoes them oldest first", async () => {
    const sent = serveUndos();
    recordChange(numbered(1));
    recordChange(numbered(2));
    // Send all four shortcuts without waiting so the test catches any that use stale history.
    for (const label of ["Undo", "Undo", "Redo", "Redo"] as const) expect(press(label)).toBe(true);
    await waitFor(() => expect(sent).toHaveLength(4), { timeout: 4000 });
    const [second, first] = sent;
    expect(sent.map(({ changeId }) => changeId)).toEqual([
      "move-2",
      "move-1",
      first!.id,
      second!.id,
    ]);
    await waitFor(() => expect(newest("Undo")).toBe(sent[3]!.id));
    expect(newest("Redo")).toBeUndefined();
  });

  it("offers Redo after keyboard Undo even when the original toast is gone", async () => {
    serveUndos();
    render(<Toaster />);
    recordChange(change);
    press("Undo");
    expect(button(await findMessage(backward), "Redo")).toBeDefined();
  });

  it("clears Redo after a new change", async () => {
    serveUndos();
    recordChange(numbered(1));
    press("Undo");
    await waitFor(() => expect(newest("Redo")).toBeDefined());
    recordChange(numbered(2));
    expect(press("Redo")).toBe(false);
    expect(newest("Undo")).toBe("move-2");
  });

  it("skips an older change already undone from its toast", async () => {
    const sent = serveUndos();
    recordChange(numbered(1));
    recordChange(numbered(2));
    // Use the older toast to undo the first change before the second.
    await pressUndo(numbered(1));
    await findMessage(backward);
    press("Undo");
    await waitFor(() => expect(sent).toHaveLength(2), { timeout: 4000 });
    expect(sent.map(({ changeId }) => changeId)).toEqual(["move-1", "move-2"]);
    await waitFor(() => expect(newest("Undo")).toBeUndefined());
  });

  it(`keeps the last ${UNDO_STEPS} changes`, async () => {
    const sent = serveUndos();
    for (let index = 0; index <= UNDO_STEPS; index += 1) recordChange(numbered(index));
    for (let index = 0; index <= UNDO_STEPS; index += 1) press("Undo");
    await waitFor(() => expect(sent).toHaveLength(UNDO_STEPS), { timeout: 10_000 });
    expect(sent.at(-1)?.changeId).toBe("move-1");
  });

  it("waits for the current change to finish and undoes it first", async () => {
    const sent = serveUndos();
    recordChange(numbered(1));
    let finish = () => {};
    const trashing = new Promise<void>((resolve) => (finish = resolve));
    void besideLine(
      nestId,
      trashing.then(() => recordChange(numbered(2))),
    );
    press("Undo");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent).toHaveLength(0);
    finish();
    await waitFor(() => expect(sent.map(({ changeId }) => changeId)).toEqual(["move-2"]));
  });

  it("discards queued Undo presses when the pending change fails and leaves the older change available", async () => {
    const sent = serveUndos();
    recordChange(numbered(1));
    let fail = () => {};
    // Failed changes show their own message, so the promise still resolves.
    void inLine(nestId, () => new Promise<void>((resolve) => (fail = resolve)));
    press("Undo");
    press("Undo");
    fail();
    await waitFor(() => expect(isChanging(nestId)).toBe(false));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sent).toHaveLength(0);
    // A fresh keypress undoes the older change.
    press("Undo");
    await waitFor(() => expect(sent.map(({ changeId }) => changeId)).toEqual(["move-1"]));
    await waitFor(() => expect(newest("Redo")).toBeDefined());
  });

  it("undoes the previous change when keyboard Undo follows a toast’s Undo", async () => {
    const sent = serveUndos();
    recordChange(numbered(1));
    recordChange(numbered(2));
    await pressUndo(numbered(2));
    press("Undo");
    await waitFor(() => expect(sent).toHaveLength(2), { timeout: 4000 });
    expect(sent.map(({ changeId }) => changeId)).toEqual(["move-2", "move-1"]);
    await waitFor(() => expect(newest("Undo")).toBeUndefined());
  });

  it("removes a rejected change and discards the queued keypresses", async () => {
    const sent = serveUndos(failed("changed"));
    render(<Toaster />);
    recordChange(numbered(1));
    recordChange(numbered(2));
    press("Undo");
    press("Undo");
    await findMessage("some files have changed since the move");
    expect(newest("Undo")).toBe("move-1");
    expect(sent).toHaveLength(1);
    // Only a fresh keypress should undo the earlier change.
    await waitFor(() => {
      press("Undo");
      expect(sent.map(({ changeId }) => changeId)).toEqual(["move-2", "move-1"]);
    });
  });

  it("keeps the change available for Undo when the user is signed out", async () => {
    serveUndos(failed("not-signed-in"));
    render(<Toaster />);
    recordChange(change);
    press("Undo");
    await findMessage("because you’re signed out");
    expect(newest("Undo")).toBe("move-1");
  });

  it("keeps the rest of a group below newer changes when its Undo stops partway", async () => {
    const sent = serveUndos(complete("undo-1"), failed("not-signed-in"));
    const group = joinChanges([numbered(1), numbered(2)], "Undo");
    recordChange(group);
    recordChange(numbered(3));
    await undoChange(client, group, "Undo");
    expect(sent.map(({ changeId }) => changeId)).toEqual(["move-1", "move-2"]);
    expect(newest("Undo")).toBe("move-3");
    removeStep(numbered(3));
    expect(newest("Undo")).toBe("move-2");
  });

  it("discards a queued keypress when the user leaves the Nest", async () => {
    const sent = serveUndos();
    const nest = renderHook(() => useShownNest(nestId));
    recordChange(change);
    let finish = () => {};
    void besideLine(nestId, new Promise<void>((resolve) => (finish = resolve)));
    press("Undo");
    nest.unmount();
    finish();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sent).toHaveLength(0);
    expect(newest("Undo")).toBe("move-1");
  });

  it("ignores Undo in editors, text fields, property controls, and menus, or when history is empty", async () => {
    document.body.innerHTML = `
      <input id="field" /><textarea id="area"></textarea>
      <div contenteditable="true"><span contenteditable="false"><button id="in-page"></button></span></div>
      <div class="cm-editor"><div id="source" tabindex="0"></div></div>
      <div role="menu"><div id="item" role="menuitem"></div></div>
      <div data-property-area=""><button id="property"></button></div>
      <input id="box" type="checkbox" /><button id="row"></button>`;
    const at = (id: string) => document.getElementById(id)!;
    expect(press("Undo", at("row"))).toBe(false);
    recordChange(change);
    for (const id of ["field", "area", "in-page", "source", "item", "property"]) {
      expect(press("Undo", at(id)), id).toBe(false);
    }
    serveUndos();
    expect(press("Undo", at("box"))).toBe(true);
    await waitFor(() => expect(newest("Redo")).toBeDefined());
    document.body.innerHTML = "";
  });
});

describe("Move messages for the open item", () => {
  it("recognizes the reverse move before the undo finishes", async () => {
    serveUndos(...Array<Read>(3).fill(running("undo-1")));
    await pressUndo();
    expect(movedHere(nestId, move.to, move.from)).toBe(true);
    await findMessage(backward);
  });

  it("forgets the reverse move if the undo fails", async () => {
    serveUndos(failed("changed"));
    await pressUndo({
      original: { kind: "move", from: "in/b.txt", to: "out/b.txt", nestName: "Personal" },
    });
    await findMessage("“b.txt” couldn’t be moved back to in");
    expect(movedHere(nestId, "out/b.txt", "in/b.txt")).toBe(false);
  });
});

describe("Updates to a toast that offered Undo", () => {
  it.each<[string, () => void]>([
    ["checking", () => showChecking(change.toastId)],
    ["progress", () => showProgress(change.toastId, null, "Move")],
    ["renamed", () => showRenamed(change.toastId, "a", "b")],
    ["moved", () => showMoved(change.toastId, "a", "b")],
    ["stopped", () => showStopped(change.toastId, { message: "Why." })],
  ])("clears the previous Undo button for %s", async (_, show) => {
    render(<Toaster />);
    act(() => showUndoable(client, change));
    await findMessage(forward);
    act(show);
    await waitFor(() => expect(messages()[0]).not.toHaveTextContent(forward));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});
