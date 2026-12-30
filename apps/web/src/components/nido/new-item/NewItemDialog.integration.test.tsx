import { compactId } from "@nido/core/addresses";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { renderNido } from "@/test/render-nido";

const nestId = demoAnswers.nest.id;
const nest = `/n/Personal-${compactId(nestId)}`;
const inbox = demoAnswers.byPath["inbox"];
const inboxAddress = `${nest}/d/inbox-${compactId(inbox?.id ?? "")}`;

/** Answers each create request with `answer` and keeps the bodies sent. */
function answerCreates(answer: () => Response | Promise<Response>): unknown[] {
  const bodies: unknown[] = [];
  server.use(
    http.post("/v1/nests/:nestId/items/create", async ({ request }) => {
      bodies.push(await request.json());
      return answer();
    }),
  );
  return bodies;
}

/** A create that answers only when `answer` is called: a slow Core. */
function answerCreatesLater() {
  let answer: (response: Response) => void = () => {};
  const answered = new Promise<Response>((resolve) => (answer = resolve));
  const bodies = answerCreates(() => answered);
  return { bodies, answer: (response: Response) => answer(response) };
}

/** Opens Contents' + and picks `row`, then answers the dialog it opens. */
async function chooseFromAdd(row: "New folder" | "New file") {
  fireEvent.click(await screen.findByRole("button", { name: "Add" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: row }));
  const dialog = await screen.findByRole("dialog", { name: row });
  const field = within(dialog).getByRole("textbox", { name: "Name" });
  await waitFor(() => expect(field).toHaveFocus());
  return { dialog, field };
}

beforeEach(() => {
  stubElementSize();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("Contents' + makes a folder or a file through the dialog", () => {
  it("offers New page, New collection, New folder, New file and New project above the uploads", async () => {
    renderNido(inboxAddress);
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    const menu = await screen.findByRole("menu");
    const rows = within(menu)
      .getAllByRole("menuitem")
      .map((row) => row.textContent);
    expect(rows.slice(0, 5)).toEqual([
      "New page",
      "New collection",
      "New folder",
      "New file",
      "New project",
    ]);
  });

  it.each([
    ["New folder", "folder", "inbox/tickets"],
    ["New file", "file", "inbox/tickets"],
  ] as const)("%s makes it in the shown folder and opens it", async (row, kind, made) => {
    const bodies = answerCreates(() =>
      HttpResponse.json({ path: made }, { status: 201, headers: { "nido-move-count": "made.1" } }),
    );
    const router = renderNido(inboxAddress);
    const { dialog, field } = await chooseFromAdd(row);
    fireEvent.change(field, { target: { value: "tickets" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(bodies).toEqual([{ kind, folder: "inbox", folderSeen: "demo.0", name: "tickets" }]),
    );
    await waitFor(() => expect(router.state.location.search).toEqual({ path: made }));
    // The link needs the new item’s reading in case its folder moves before the item opens.
    expect(router.state.location.state.seen).toBe("made.1");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("makes the item on Enter", async () => {
    const bodies = answerCreates(() =>
      HttpResponse.json({ path: "inbox/todo.txt" }, { status: 201 }),
    );
    renderNido(inboxAddress);
    const { field } = await chooseFromAdd("New file");
    fireEvent.change(field, { target: { value: "todo.txt" } });
    fireEvent.submit(field.closest("form")!);
    await waitFor(() =>
      expect(bodies).toEqual([
        { kind: "file", folder: "inbox", folderSeen: "demo.0", name: "todo.txt" },
      ]),
    );
  });

  it("makes nothing on Escape, and gives focus back to +", async () => {
    const bodies = answerCreates(() => HttpResponse.json({ path: "x" }, { status: 201 }));
    renderNido(inboxAddress);
    const { field } = await chooseFromAdd("New folder");
    fireEvent.change(field, { target: { value: "tickets" } });
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: "Add" })).toHaveFocus());
    expect(bodies).toEqual([]);
  });

  it("keeps the dialog open with the reason when the name is taken", async () => {
    answerCreates(() =>
      HttpResponse.json(
        {
          error: {
            code: "name-taken",
            message: "Unable to create `receipts`: the name is taken",
            existing: "folder",
          },
        },
        { status: 409 },
      ),
    );
    renderNido(inboxAddress);
    const { dialog, field } = await chooseFromAdd("New folder");
    fireEvent.change(field, { target: { value: "receipts" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "A folder with this name already exists in “inbox”.",
    );
    expect(screen.getByRole("dialog", { name: "New folder" })).toBeInTheDocument();
    expect(field).toHaveValue("receipts");
  });

  it("stays open while Create is at work, then opens what it made", async () => {
    const slow = answerCreatesLater();
    const router = renderNido(inboxAddress);
    const { dialog, field } = await chooseFromAdd("New folder");
    fireEvent.change(field, { target: { value: "tickets" } });
    const create = within(dialog).getByRole("button", { name: "Create" });
    fireEvent.click(create);
    await waitFor(() => expect(slow.bodies).toHaveLength(1));
    await waitFor(() => expect(create).toHaveAttribute("aria-busy", "true"));
    expect(field).toHaveAttribute("readonly");
    // Escape, Cancel and Close all wait for the answer.
    fireEvent.keyDown(field, { key: "Escape" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole("dialog", { name: "New folder" })).toBeInTheDocument();
    slow.answer(HttpResponse.json({ path: "inbox/tickets" }, { status: 201 }));
    await waitFor(() => expect(router.state.location.search).toEqual({ path: "inbox/tickets" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(slow.bodies).toHaveLength(1);
  });

  it("stays open while Create is at work, then shows a refusal", async () => {
    const slow = answerCreatesLater();
    renderNido(inboxAddress);
    const { dialog, field } = await chooseFromAdd("New folder");
    fireEvent.change(field, { target: { value: "receipts" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(slow.bodies).toHaveLength(1));
    fireEvent.keyDown(field, { key: "Escape" });
    slow.answer(
      HttpResponse.json(
        {
          error: {
            code: "name-taken",
            message: "Unable to create `receipts`: the name is taken",
            existing: "folder",
          },
        },
        { status: 409 },
      ),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "A folder with this name already exists in “inbox”.",
    );
    expect(screen.getByRole("dialog", { name: "New folder" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Create" })).not.toHaveAttribute("aria-busy");
    // Once the answer is in, Escape closes it again.
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("refuses a name with a slash before asking", async () => {
    const bodies = answerCreates(() => HttpResponse.json({ path: "x" }, { status: 201 }));
    renderNido(inboxAddress);
    const { dialog, field } = await chooseFromAdd("New file");
    fireEvent.change(field, { target: { value: "a/b" } });
    expect(within(dialog).getByRole("alert")).toHaveTextContent("A name can't contain /.");
    expect(within(dialog).getByRole("button", { name: "Create" })).toBeDisabled();
    fireEvent.submit(field.closest("form")!);
    expect(bodies).toEqual([]);
  });

  it("offers no New rows for a file", async () => {
    const notes = demoAnswers.byPath["resources/samples/notes.txt"];
    renderNido(`${nest}/f/notes-txt-${compactId(notes?.id ?? "")}`);
    await screen.findByRole("navigation", { name: "Explorer" });
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  });
});
