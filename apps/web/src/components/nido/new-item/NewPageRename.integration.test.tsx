import { compactId } from "@nido/core/addresses";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { toast } from "@nido/ui";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";
import { blockedPreview, moveId } from "../../../../.storybook/move-previews";

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
// Use an existing demo Page as the result of each successful create request.
const made = "resources/manual-page";

/** Answers each create request with the Page at `made`. */
function answerCreates() {
  server.use(
    http.post("/v1/nests/:nestId/items/create", () =>
      HttpResponse.json({ path: made }, { status: 201 }),
    ),
  );
}

/** Record rename requests and report that the destination already exists. */
function answerTaken(to: string): unknown[] {
  const started: unknown[] = [];
  server.use(
    http.post("/v1/nests/:nestId/moves", async ({ request }) => {
      started.push(await request.json());
      return HttpResponse.json({ id: moveId }, { status: 202 });
    }),
    http.get("/v1/nests/:nestId/moves/:id", () =>
      HttpResponse.json({
        ...blockedPreview("target-exists", "The target already exists."),
        from: made,
        to,
      }),
    ),
  );
  return started;
}

/** Choose Add → New page in Pages and return the Name field in the breadcrumb. */
async function newPage(): Promise<HTMLInputElement> {
  answerCreates();
  renderNido(`${nest}/pages`);
  fireEvent.click(await screen.findByRole("button", { name: "Add" }, firstPage));
  fireEvent.click(await screen.findByRole("menuitem", { name: "New page" }));
  const field = await screen.findByRole<HTMLInputElement>("textbox", { name: "Name" }, firstPage);
  expect(field.closest("nav")).toHaveAccessibleName("Breadcrumb");
  return field;
}

/**
 * Refuses each create: the folder has gone. With `held`, the refusal waits until the function it
 * gives is called.
 */
function refuseCreates({ held = false } = {}): () => void {
  let release = () => {};
  const answered = held ? new Promise<void>((done) => (release = done)) : Promise.resolve();
  server.use(
    http.post("/v1/nests/:nestId/items/create", async () => {
      await answered;
      return HttpResponse.json(
        {
          error: {
            code: "folder-not-found",
            message: "Unable to create: the folder `gone` doesn't exist",
          },
        },
        { status: 400 },
      );
    }),
  );
  return release;
}

beforeEach(() => stubElementSize());

afterEach(() => {
  cleanup();
  toast.close();
  localStorage.clear();
});

describe("A new Page's name in the breadcrumb", () => {
  it("opens as a field with the whole name selected", firstPageTest, async () => {
    const field = await newPage();
    expect(field).toHaveFocus();
    expect(field.value).toBe("manual-page");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, "manual-page".length]);
  });

  it("keeps the name on Escape", firstPageTest, async () => {
    const started = answerTaken(`resources/unused`);
    const field = await newPage();
    fireEvent.change(field, { target: { value: "Trip plan" } });
    fireEvent.keyDown(field, { key: "Escape" });
    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    await waitFor(() => expect(within(breadcrumb).queryByRole("textbox")).toBeNull());
    // Escape restores the breadcrumb title “Manual Page” from the unchanged name “manual-page”.
    expect(within(breadcrumb).getByText("Manual Page")).toBeVisible();
    expect(started).toEqual([]);
  });

  it("shows why a taken name is refused, and stays open", firstPageTest, async () => {
    const started = answerTaken("resources/samples");
    const field = await newPage();
    fireEvent.change(field, { target: { value: "samples" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(started).toEqual([{ from: made, to: "resources/samples" }]));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to rename: another file with this name (samples) already exists in this folder.",
    );
    expect(field).toBeInTheDocument();
    expect(field.value).toBe("samples");
  });
});

describe("When creating a Page from a menu fails", () => {
  it("gives focus back to the row it was chosen on", async () => {
    refuseCreates();
    renderNido(nest);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    const row = await within(explorer).findByRole("button", { name: "inbox" });
    // A right click focuses the row first, as in a browser.
    row.focus();
    fireEvent.contextMenu(row, { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "New page" }));
    expect(await screen.findByText(/The folder/)).toHaveTextContent(
      "The folder gone doesn't exist.",
    );
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(row).toHaveFocus());
  });

  it("returns focus to the row if creation fails after the menu closes", async () => {
    const refuse = refuseCreates({ held: true });
    renderNido(nest);
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    const row = await within(explorer).findByRole("button", { name: "inbox" });
    row.focus();
    fireEvent.contextMenu(row, { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "New page" }));
    // The menu leaves focus for the field that would open.
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(row).not.toHaveFocus();
    refuse();
    expect(await screen.findByText(/The folder/)).toHaveTextContent(
      "The folder gone doesn't exist.",
    );
    await waitFor(() => expect(row).toHaveFocus());
  });

  it("gives focus back to the Explorer's New", async () => {
    refuseCreates();
    renderNido(nest);
    const newButton = await screen.findByRole("button", { name: "New" });
    fireEvent.click(newButton);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Page" }));
    expect(await screen.findByText(/The folder/)).toHaveTextContent(
      "The folder gone doesn't exist.",
    );
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(newButton).toHaveFocus());
  });

  it("gives focus back to the card's More actions", async () => {
    refuseCreates();
    const card = demoAnswers.byPath.projects;
    renderNido(`${nest}/d/projects-${compactId(card?.id ?? "")}`);
    const more = await screen.findByRole("button", { name: "More actions for general-project" });
    fireEvent.click(more);
    fireEvent.click(await screen.findByRole("menuitem", { name: "New page" }));
    expect(await screen.findByText(/The folder/)).toHaveTextContent(
      "The folder gone doesn't exist.",
    );
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(more).toHaveFocus());
  });
});
