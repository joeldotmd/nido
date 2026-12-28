import { compactId } from "@nido/core/addresses";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { toast } from "@nido/ui";
import { titleSavesSettled } from "@/api/readings";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { titleMoved } from "@/test/move-labels";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";

/**
 * Act while the page and lists still show the old path after a title save. The app should send each
 * action with the displayed path and its reading so the API can follow the move.
 */

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
const manualPage = `${nest}/p/manual-page-${compactId(demoAnswers.byPath["resources/manual-page"]?.id ?? "")}`;

/** Return the next path in `paths` for each title save and record the requests. */
function answerTitles(...paths: string[]) {
  const sent: { path: string; title: string }[] = [];
  server.use(
    http.post("/v1/nests/:nestId/items/title", async ({ request }) => {
      sent.push((await request.json()) as { path: string; title: string });
      const path = paths[Math.min(sent.length - 1, paths.length - 1)] ?? "resources/manual-page";
      return HttpResponse.json({ path, moved: true, changeId: `c${sent.length}` }, titleMoved());
    }),
  );
  return sent;
}

/** Delay all subsequent item reads so the page and lists keep showing the old paths. */
function holdReads() {
  const never = new Promise<never>(() => {});
  server.use(
    http.get("/v1/nests/:nestId/items", () => never),
    http.get("/v1/nests/:nestId/items/by-path", () => never),
    http.get("/v1/items/:id", () => never),
    http.get("/v1/items", () => never),
  );
}

async function saveTitle(title: string) {
  const field = await screen.findByRole<HTMLTextAreaElement>(
    "textbox",
    { name: "Title" },
    firstPage,
  );
  field.focus();
  fireEvent.change(field, { target: { value: title } });
  fireEvent.keyDown(field, { key: "Enter" });
  return field;
}

beforeEach(() => stubElementSize());

afterEach(async () => {
  answerTitles();
  cleanup();
  await titleSavesSettled();
  toast.close();
});

describe("Actions just after a title save", () => {
  it("creates a page in the shown folder, with its reading", firstPageTest, async () => {
    const sent = answerTitles("resources/trip-plan");
    const created: { folder: string }[] = [];
    server.use(
      http.post("/v1/nests/:nestId/items/create", async ({ request }) => {
        created.push((await request.json()) as { folder: string });
        return HttpResponse.json({ error: { code: "internal", message: "" } }, { status: 500 });
      }),
    );
    renderNido(manualPage);
    await screen.findByRole("button", { name: "New" }, firstPage);
    await saveTitle("Trip plan");
    await waitFor(() => expect(sent).toHaveLength(1));
    await titleSavesSettled();
    holdReads();
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Page" }));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({ folder: "resources/manual-page", folderSeen: "demo.0" });
  });

  it("sends the second title save with the page's first reading", firstPageTest, async () => {
    const sent = answerTitles("resources/samples-2", "resources/trip-plan");
    renderNido(manualPage);
    const field = await saveTitle("Samples 2");
    await waitFor(() => expect(sent).toHaveLength(1));
    await titleSavesSettled();
    holdReads();
    field.focus();
    fireEvent.change(field, { target: { value: "Trip plan" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent).toEqual([
      { path: "resources/manual-page", seen: "demo.0", title: "Samples 2" },
      { path: "resources/manual-page", seen: "demo.0", title: "Trip plan" },
    ]);
  });

  it(
    "moves an item to the folder the picker shows, with both readings",
    firstPageTest,
    async () => {
      const sent = answerTitles("resources/trip-plan");
      const started: { from: string; to: string }[] = [];
      server.use(
        http.post("/v1/nests/:nestId/moves", async ({ request }) => {
          started.push((await request.json()) as { from: string; to: string });
          return HttpResponse.json({ error: { code: "internal", message: "" } }, { status: 500 });
        }),
      );
      renderNido(manualPage);
      await saveTitle("Trip plan");
      await waitFor(() => expect(sent).toHaveLength(1));
      await titleSavesSettled();
      // The Explorer and folder picker both reload the folder at its old path.
      const explorer = within(await screen.findByRole("navigation", { name: "Explorer" }));
      fireEvent.click(
        await explorer.findByRole("button", { name: "More actions for syntax-tour" }, firstPage),
      );
      fireEvent.keyDown(await screen.findByRole("menuitem", { name: "Move" }), { key: "Enter" });
      const dialog = await screen.findByRole("dialog", { name: "Move" });
      const destination = within(within(dialog).getByRole("list", { name: "Destination" }));
      fireEvent.click(await destination.findByRole("button", { name: "manual-page" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Move" }));
      await waitFor(() => expect(started).toHaveLength(1));
      expect(started[0]).toEqual({
        from: "resources/syntax-tour",
        fromSeen: "demo.0",
        to: "resources/manual-page/syntax-tour",
        toSeen: "demo.0",
      });
    },
  );
});
