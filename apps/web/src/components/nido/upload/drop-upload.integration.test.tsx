import { compactId } from "@nido/core/addresses";
import { act, createEvent, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { toast } from "@nido/ui";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";
import { runOf } from "../../../../.storybook/demo-collection";
import { demoItem } from "../../../../.storybook/demo-items";
import { uploadFolder } from "@/test/upload-plan";
import type { DroppedFileEntry } from "./dropped-files";

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
const address = (path: string) =>
  `${nest}/d/${path.split("/").at(-1)}-${compactId(demoItem(path).id ?? "")}`;

/** Answers the upload API with no clashes, each upload landing `landed`. Returns each upload's folder. */
function answerUploads(landed: (folder: string) => string[]) {
  const folders: string[] = [];
  server.use(
    http.post("/v1/nests/:nestId/uploads/clashes", () => HttpResponse.json({ clashes: [] })),
    http.post("/v1/nests/:nestId/uploads", async ({ request }) => {
      const form = await request.formData();
      const folder = uploadFolder(form);
      folders.push(folder);
      return HttpResponse.json({
        items: landed(folder).map((path) => ({
          name: path.split("/").at(-1),
          path,
          outcome: "created",
        })),
        changeId: "upload-1",
        replaced: [],
      });
    }),
  );
  return folders;
}

const fileEntry = (name: string): DroppedFileEntry => ({
  isFile: true,
  isDirectory: false,
  name,
  file: (done) => done(new File([name], name)),
});

/** What a drag of `names`, as files from the system, carries. */
const files = (...names: string[]) => ({
  types: ["Files"],
  dropEffect: "none",
  items: names.map((name) => ({
    kind: "file",
    webkitGetAsEntry: () => fileEntry(name),
    getAsFile: () => null,
  })),
});

/** Fires a drag event at `element` carrying `transfer`; returns the event. */
function drag(
  type: "dragEnter" | "dragOver" | "dragLeave" | "drop",
  element: Element,
  transfer: object,
) {
  const event = createEvent[type](element);
  // jsdom has no DataTransfer, and the stand-in Testing Library makes can't take a dropEffect.
  Object.defineProperty(event, "dataTransfer", { value: transfer });
  fireEvent(element, event);
  return event;
}

/** Drags `transfer` onto `element`, as the pointer arriving there would. */
function dragOnto(element: Element, transfer: object) {
  drag("dragEnter", element, transfer);
  return drag("dragOver", element, transfer);
}

const explorer = () => screen.getByRole("navigation", { name: "Explorer" });
const explorerRow = (name: string) =>
  within(explorer()).getByRole("button", { name }).closest<HTMLElement>("[data-row-index]")!;

describe("Drop to upload", () => {
  // The lists draw only the rows that fit, which needs a size.
  beforeEach(() => stubElementSize());
  afterEach(() => act(() => toast.close()));

  it(
    "over Contents, uploads into the folder shown, then shows what landed tinted a moment in the Explorer",
    firstPageTest,
    async () => {
      // A file the demo Nest has, so the Explorer's listing holds it, as after a Replace.
      const folders = answerUploads((folder) => [`${folder}/notes.txt`]);
      renderNido(address("resources/samples"));
      const card = await screen.findByRole("link", { name: "photo.png" }, firstPage);
      const transfer = files("notes.txt");
      const over = dragOnto(card, transfer);
      expect(over.defaultPrevented).toBe(true);
      expect(transfer.dropEffect).toBe("copy");
      // Over a file's card, the folder shown takes the drop.
      expect(screen.getByText("Upload to “samples”")).toBeDefined();
      drag("drop", card, transfer);
      expect(screen.queryByText("Upload to “samples”")).toBeNull();

      expect(await screen.findByText("Uploaded “notes.txt” to “samples”")).toBeDefined();
      expect(folders).toEqual(["resources/samples"]);
      // Tinted in the Explorer, its folders open, not the grey of the open item; Contents stays.
      const tinted = () =>
        within(explorer())
          .queryByRole("button", { name: "notes.txt" })
          ?.closest(".nido-just-uploaded") ?? null;
      await waitFor(() => expect(tinted()).not.toBeNull());
      expect(screen.getByRole("heading", { name: "samples" })).toBeDefined();
      // About 2 seconds after it shows, the tint fades.
      await waitFor(() => expect(tinted()).toBeNull(), { timeout: 4000 });
    },
  );

  it("over a Collection, uploads into its folder", firstPageTest, async () => {
    const folders = answerUploads((folder) => [`${folder}/notes.txt`]);
    const page = demoItem("resources/manual-page");
    const details = demoAnswers.byId[page.id ?? ""];
    const summary = { ...page, modes: ["collection", ...page.modes] };
    server.use(
      http.get("/v1/items/:itemId", () => HttpResponse.json({ ...details, summary })),
      http.get("/v1/nests/:nestId/items/collection", () => HttpResponse.json(runOf([]))),
    );
    renderNido(`${nest}/p/manual-page-${compactId(page.id ?? "")}`);
    const table = await screen.findByRole("table", {}, firstPage);
    const transfer = files("notes.txt");
    dragOnto(table, transfer);
    expect(transfer.dropEffect).toBe("copy");
    expect(screen.getByText("Upload to “manual-page”")).toBeDefined();
    drag("drop", table, transfer);
    await waitFor(() => expect(folders).toEqual(["resources/manual-page"]));
  });

  it("takes the tint off what an upload shows at the next click", firstPageTest, async () => {
    answerUploads((folder) => [`${folder}/notes.txt`]);
    renderNido(address("resources/samples"));
    const card = await screen.findByRole("link", { name: "photo.png" }, firstPage);
    const transfer = files("notes.txt");
    dragOnto(card, transfer);
    drag("drop", card, transfer);
    const tinted = () =>
      within(explorer())
        .queryByRole("button", { name: "notes.txt" })
        ?.closest(".nido-just-uploaded") ?? null;
    await waitFor(() => expect(tinted()).not.toBeNull());
    // A click doesn't count until the Explorer has drawn the row and the tint counts as seen, so
    // click again until it does. Each try is well within the 2s the tint lasts, so only the click
    // can take it off.
    const heading = screen.getByRole("heading", { name: "samples" });
    await waitFor(
      () => {
        fireEvent.pointerDown(heading);
        expect(tinted()).toBeNull();
      },
      { timeout: 1000 },
    );
  });

  it("over a folder's card in Contents, uploads into that folder", firstPageTest, async () => {
    const folders = answerUploads((folder) => [`${folder}/a.txt`]);
    renderNido(address("resources"));
    const link = await screen.findByRole("link", { name: "samples" }, firstPage);
    const card = link.closest<HTMLElement>("[data-drop-path]")!;
    const transfer = files("a.txt");
    dragOnto(link, transfer);
    expect(card.classList).toContain("nido-drop-target");
    expect(screen.getByText("Upload to “samples”")).toBeDefined();
    drag("drop", link, transfer);
    await waitFor(() => expect(folders).toEqual(["resources/samples"]));
  });

  it(
    "in the Explorer, opens a closed folder held over, and takes a file's folder",
    firstPageTest,
    async () => {
      const folders = answerUploads((folder) => [`${folder}/a.txt`]);
      renderNido(nest);
      await within(
        await screen.findByRole("navigation", { name: "Explorer" }, firstPage),
      ).findByRole("button", { name: "inbox" }, firstPage);
      const transfer = files("a.txt");
      dragOnto(explorerRow("inbox"), transfer);
      // The folder's block is highlighted, and the folder opens a moment later.
      expect(explorer().querySelector(".nido-drop-target")).not.toBeNull();
      const note = await within(explorer()).findByRole(
        "button",
        { name: "quick-note.md" },
        { timeout: 3000 },
      );
      drag("dragOver", note, transfer);
      drag("drop", note, transfer);
      await waitFor(() => expect(folders).toEqual(["inbox"]));
    },
  );

  it("over a folder Page, uploads into the Page itself", firstPageTest, async () => {
    const folders = answerUploads((folder) => [`${folder}/a.txt`]);
    renderNido(`${nest}/p/syntax-tour-${compactId(demoItem("resources/syntax-tour").id ?? "")}`);
    // The Page's title, above its text.
    const title = await screen.findByRole("heading", { name: "Syntax Tour", level: 1 }, firstPage);
    const transfer = files("a.txt");
    dragOnto(title, transfer);
    expect(await screen.findByText("Upload to “syntax-tour”")).toBeDefined();
    drag("drop", title, transfer);
    await waitFor(() => expect(folders).toEqual(["resources/syntax-tour"]));
  });

  it(
    "over a Page of one file, uploads into its folder, and leaves the Page as it was",
    firstPageTest,
    async () => {
      const folders = answerUploads((folder) => [`${folder}/a.txt`]);
      renderNido(`${nest}/p/quick-note-md-${compactId(demoItem("inbox/quick-note.md").id ?? "")}`);
      const text = await screen.findByText("A note without frontmatter.", {}, firstPage);
      const transfer = files("a.txt");
      const over = dragOnto(text, transfer);
      expect(over.defaultPrevented).toBe(true);
      expect(await screen.findByText("Upload to “inbox”")).toBeDefined();
      drag("drop", text, transfer);
      await waitFor(() => expect(folders).toEqual(["inbox"]));
      expect(text.textContent).toBe("A note without frontmatter.");
    },
  );

  it("below the Explorer's rows, uploads into the Nest's top", firstPageTest, async () => {
    const folders = answerUploads((folder) => [folder === "." ? "a.txt" : `${folder}/a.txt`]);
    renderNido(nest);
    await within(await screen.findByRole("navigation", { name: "Explorer" }, firstPage)).findByRole(
      "button",
      { name: "inbox" },
      firstPage,
    );
    const transfer = files("a.txt");
    dragOnto(explorer(), transfer);
    expect(explorer().classList).toContain("nido-drop-target");
    drag("drop", explorer(), transfer);
    await waitFor(() => expect(folders).toEqual(["."]));
  });

  it(
    "takes no drag of text, and lets nothing be dropped where it can't upload",
    firstPageTest,
    async () => {
      answerUploads(() => []);
      renderNido(nest);
      const nav = await screen.findByRole("navigation", { name: "Explorer" }, firstPage);
      const text = { types: ["text/plain"], dropEffect: "none", items: [] };
      expect(dragOnto(nav, text).defaultPrevented).toBe(false);
      expect(nav.classList).not.toContain("nido-drop-target");

      // Over the tabs row, files can't be dropped: the browser would open them in place of the app.
      const tabs = screen.getByRole("tablist", { name: "Open tabs" });
      const transfer = files("a.txt");
      expect(drag("dragOver", tabs, transfer).defaultPrevented).toBe(true);
      expect(transfer.dropEffect).toBe("none");
    },
  );
});
