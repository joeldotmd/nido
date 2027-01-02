import { compactId } from "@nido/core/addresses";
import type { UploadClash } from "@nido/core/content-contract";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "@nido/ui";
import { demoAnswers } from "@/demo/demo-answers";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { server } from "@/test/msw-server";
import { firstPage, firstPageTest, renderNido } from "@/test/render-nido";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { demoItem } from "../../../../.storybook/demo-items";
import { forgetLine } from "../move/change-line";
import { forgetPresses } from "../undo/undo-keys";
import { forgetSteps, newestStep, recordChange } from "../undo/undo-list";

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
const samples = `${nest}/d/samples-${compactId(demoItem("resources/samples").id ?? "")}`;

type Sent = { plan: unknown; parts: [string, string][] };

/**
 * Answers the clash check with `clashes`, and each upload with the next of `answers` (the last one
 * again after that). Returns what each upload sent: its plan, then each part's name with the path
 * or file name.
 */
function answerUploads(clashes: UploadClash[], ...answers: (() => Response)[]) {
  const sent: Sent[] = [];
  server.use(
    http.post("/v1/nests/:nestId/uploads/clashes", () => HttpResponse.json({ clashes })),
    http.post("/v1/nests/:nestId/uploads", async ({ request }) => {
      const form = await request.formData();
      const parts = [...form.entries()];
      const [, plan] = parts.shift() ?? [];
      sent.push({
        plan: JSON.parse(String(plan)),
        parts: parts.map(([name, value]) => [name, typeof value === "string" ? value : value.name]),
      });
      const answer = answers[Math.min(sent.length - 1, answers.length - 1)];
      return answer ? answer() : HttpResponse.json({ items: [], changeId: null, replaced: [] });
    }),
  );
  return sent;
}

const landed = (...names: string[]) =>
  HttpResponse.json({
    items: names.map((name) => ({ name, path: `resources/samples/${name}`, outcome: "created" })),
    changeId: "upload-1",
    replaced: [],
  });

/** Settings with the Duplicate names setting at `value`. */
const duplicateNames = (value: "keep-both" | "replace"): SettingsStreamState => ({
  connection: "live",
  ready: true,
  snapshot: {
    status: "ok",
    revision: "0".repeat(64),
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, "files.duplicateNames": value },
    sources: { ...DEFAULT_SETTING_SOURCES, "files.duplicateNames": "file" },
    issues: [],
  },
});

/** Opens samples' Contents, picks Upload files from its + and chooses `files`. */
async function uploadFiles(...files: File[]) {
  await uploadFilesWith(undefined, ...files);
}

/** `uploadFiles`, with the pages seeing `settings`. */
async function uploadFilesWith(settings: SettingsStreamState | undefined, ...files: File[]) {
  renderNido(samples, settings);
  fireEvent.click(await screen.findByRole("button", { name: "Add" }, firstPage));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Upload files" }));
  const input = screen.getByTestId<HTMLInputElement>("upload-files-input");
  fireEvent.change(input, { target: { files } });
}

const file = (name: string) => new File([name], name);

describe("Upload", () => {
  afterEach(() => {
    act(() => toast.close());
    forgetLine();
    forgetPresses();
    forgetSteps();
  });

  it("sends the picked files into the folder shown and says so", firstPageTest, async () => {
    const sent = answerUploads([], () => landed("a.txt", "b.txt"));
    await uploadFiles(file("a.txt"), file("b.txt"));
    expect(await screen.findByText("Uploaded 2 items to “samples”")).toBeDefined();
    expect(sent).toEqual([
      {
        plan: { folder: "resources/samples", folderSeen: "demo.0", choices: {}, folders: [] },
        parts: [
          ["path", "a.txt"],
          ["file", "a.txt"],
          ["path", "b.txt"],
          ["file", "b.txt"],
        ],
      },
    ]);
  });

  it(
    "asks about each taken name first, and leaves out an item whose answer is Skip",
    firstPageTest,
    async () => {
      const sent = answerUploads(
        [
          { name: "a.txt", existing: "file", keepBothName: "a (2).txt" },
          { name: "b.txt", existing: "file", keepBothName: "b (2).txt" },
        ],
        () => landed("a (2).txt"),
      );
      await uploadFiles(file("a.txt"), file("b.txt"));
      const dialog = await screen.findByRole("dialog");
      expect(dialog.textContent).toContain("A file named “a.txt” already exists in");
      expect(screen.queryByRole("button", { name: "Merge" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Keep both" }));
      await waitFor(() =>
        expect(screen.getByRole("dialog").textContent).toContain(
          "A file named “b.txt” already exists",
        ),
      );
      fireEvent.click(screen.getByRole("button", { name: "Skip" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]).toEqual({
        plan: {
          folder: "resources/samples",
          folderSeen: "demo.0",
          choices: { "a.txt": "keep-both", "b.txt": "cancel" },
          folders: [],
        },
        parts: [
          ["path", "a.txt"],
          ["file", "a.txt"],
        ],
      });
    },
  );

  it(
    "under the Duplicate names setting's Keep both, asks nothing and lets the API keep both",
    firstPageTest,
    async () => {
      let checked = false;
      const sent = answerUploads(
        [{ name: "a.txt", existing: "file", keepBothName: "a (2).txt" }],
        () =>
          HttpResponse.json({
            items: [{ name: "a.txt", path: "resources/samples/a (2).txt", outcome: "kept-both" }],
            changeId: "upload-1",
            replaced: [],
          }),
      );
      server.use(
        http.post("/v1/nests/:nestId/uploads/clashes", () => {
          checked = true;
          return HttpResponse.json({ clashes: [] });
        }),
      );
      await uploadFilesWith(duplicateNames("keep-both"), file("a.txt"));
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]?.plan).toEqual({
        folder: "resources/samples",
        folderSeen: "demo.0",
        choices: {},
        folders: [],
      });
      expect(checked).toBe(false);
      expect(screen.queryByText(/already exists/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    },
  );

  it(
    "under the Duplicate names setting's Replace, asks nothing and lets the API replace",
    firstPageTest,
    async () => {
      const sent = answerUploads(
        [{ name: "a.txt", existing: "file", keepBothName: "a (2).txt" }],
        () =>
          HttpResponse.json({
            items: [{ name: "a.txt", path: "resources/samples/a.txt", outcome: "replaced" }],
            changeId: "upload-1",
            replaced: ["resources/samples/a.txt"],
          }),
      );
      await uploadFilesWith(duplicateNames("replace"), file("a.txt"));
      await waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]?.plan).toEqual({
        folder: "resources/samples",
        folderSeen: "demo.0",
        choices: {},
        folders: [],
      });
      expect(screen.queryByText(/already exists/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    },
  );

  // Include a free file to distinguish Skip, which sends it, from Cancel, which sends nothing.
  const oneTaken = () =>
    answerUploads([{ name: "a.txt", existing: "file", keepBothName: "a (2).txt" }], () =>
      landed("c.txt"),
    );

  it(
    "sends nothing at all when the answer is Cancel, not even a free file",
    firstPageTest,
    async () => {
      const sent = oneTaken();
      await uploadFiles(file("a.txt"), file("c.txt"));
      await screen.findByRole("button", { name: "Skip" });
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(sent).toEqual([]);
      expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
      expect(screen.queryByText(/Upload(ing|ed)/)).toBeNull();
    },
  );

  it("sends the rest when the answer is Skip", firstPageTest, async () => {
    const sent = oneTaken();
    await uploadFiles(file("a.txt"), file("c.txt"));
    fireEvent.click(await screen.findByRole("button", { name: "Skip" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      plan: {
        folder: "resources/samples",
        folderSeen: "demo.0",
        choices: { "a.txt": "cancel" },
        folders: [],
      },
      parts: [
        ["path", "c.txt"],
        ["file", "c.txt"],
      ],
    });
  });

  it("asks nothing more after Cancel", firstPageTest, async () => {
    const sent = answerUploads([
      { name: "a.txt", existing: "file", keepBothName: "a (2).txt" },
      { name: "b.txt", existing: "file", keepBothName: "b (2).txt" },
    ]);
    await uploadFiles(file("a.txt"), file("b.txt"));
    await screen.findByRole("button", { name: "Skip" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    // No question about b.txt opened after it.
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    expect(sent).toEqual([]);
  });

  it("makes the same choice for the others when the box is ticked", firstPageTest, async () => {
    const sent = answerUploads(
      ["a.txt", "b.txt", "c.txt"].map((name) => ({
        name,
        existing: "file" as const,
        keepBothName: name.replace(".txt", " (2).txt"),
      })),
      () => landed("a.txt", "b.txt", "c.txt"),
    );
    await uploadFiles(file("a.txt"), file("b.txt"), file("c.txt"));
    await screen.findByRole("dialog");
    fireEvent.click(screen.getByRole("checkbox", { name: "Apply to all 3 when possible" }));
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    // Asked once: no clash dialog left (the toast is a dialog too).
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    expect(sent[0]?.plan).toEqual({
      folder: "resources/samples",
      folderSeen: "demo.0",
      choices: { "a.txt": "replace", "b.txt": "replace", "c.txt": "replace" },
      folders: [],
    });
  });

  it(
    "asks again if a different item has the name when the user chooses Replace",
    firstPageTest,
    async () => {
      const clash: UploadClash = { name: "a.txt", existing: "file", keepBothName: "a (2).txt" };
      const error = { code: "upload-clash", message: "Taken.", clashes: [clash] };
      const sent = answerUploads(
        [clash],
        () =>
          HttpResponse.json({ error }, { status: 409, headers: { "nido-move-count": "now.2" } }),
        () => landed("a.txt"),
      );
      server.use(
        http.post("/v1/nests/:nestId/uploads/clashes", () =>
          HttpResponse.json({ clashes: [clash] }, { headers: { "nido-move-count": "now.1" } }),
        ),
      );
      await uploadFiles(file("a.txt"));
      fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
      await waitFor(() => expect(sent).toHaveLength(2));
      expect(sent.map(({ plan }) => plan)).toEqual(
        ["now.1", "now.2"].map((seen) =>
          expect.objectContaining({
            choices: { "a.txt": "replace" },
            takenSeen: { "a.txt": seen },
          }),
        ),
      );
    },
  );

  it("lists what didn't land and why, and Retry sends just those", firstPageTest, async () => {
    const sent = answerUploads(
      [],
      () =>
        HttpResponse.json(
          {
            error: {
              code: "upload-incomplete",
              message: "The upload stopped partway.",
              upload: {
                items: [{ name: "a.txt", path: "resources/samples/a.txt", outcome: "created" }],
                failed: [{ name: "b.txt", reason: "disk-full", code: "ENOSPC" }],
              },
            },
          },
          { status: 500 },
        ),
      () => landed("b.txt", "c.txt"),
    );
    await uploadFiles(file("a.txt"), file("b.txt"), file("c.txt"));
    const retry = await screen.findByRole("button", { name: "Retry missing items" });
    expect(document.body.textContent).toContain(
      "1 of 3 items uploaded. The disk is full. “b.txt” couldn’t be uploaded. The upload stopped before it reached “c.txt”.",
    );
    fireEvent.click(retry);
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]?.parts).toEqual([
      ["path", "b.txt"],
      ["file", "b.txt"],
      ["path", "c.txt"],
      ["file", "c.txt"],
    ]);
    expect(await screen.findByText("Uploaded 2 items to “samples”")).toBeDefined();
  });

  it(
    "says why when the API can't follow the folder, and sends nothing",
    firstPageTest,
    async () => {
      // Simulate a name conflict check for a folder loaded before the API restarted.
      const stale = "This view is out of date. Try again.";
      const sent = answerUploads([]);
      server.use(
        http.post("/v1/nests/:nestId/uploads/clashes", () =>
          HttpResponse.json({ error: { code: "reading-stale", message: stale } }, { status: 409 }),
        ),
      );
      await uploadFiles(file("a.txt"));
      expect(await screen.findByText(/This view is out of date/)).toBeDefined();
      expect(sent).toEqual([]);
    },
  );

  it("says why a Replace couldn't move the old item to trash", firstPageTest, async () => {
    answerUploads([{ name: "a.txt", existing: "file", keepBothName: "a (2).txt" }], () =>
      HttpResponse.json(
        {
          error: {
            code: "upload-incomplete",
            message: "The upload stopped partway.",
            upload: {
              items: [],
              failed: [
                {
                  name: "a.txt",
                  reason: "other",
                  message:
                    "Unable to move `resources/samples/a.txt` to trash: it is being used by another app.",
                },
              ],
            },
          },
        },
        { status: 500 },
      ),
    );
    await uploadFiles(file("a.txt"));
    fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
    await screen.findByRole("button", { name: "Retry missing items" });
    expect(document.body.textContent).toContain(
      "The upload didn't finish. Unable to move resources/samples/a.txt to trash: it is being used by another app.",
    );
    expect(screen.getByText("resources/samples/a.txt").tagName).toBe("CODE");
  });

  it(
    "offers Undo and Redo for a replacement and skips Undo for a new file",
    firstPageTest,
    async () => {
      const undone: unknown[] = [];
      answerUploads(
        [],
        () =>
          HttpResponse.json({
            items: [{ name: "a.txt", path: "resources/samples/a.txt", outcome: "replaced" }],
            changeId: "upload-1",
            replaced: ["resources/samples/a.txt"],
          }),
        () => landed("b.txt"),
      );
      server.use(
        http.post("/v1/nests/:nestId/undos", async ({ request }) => {
          const body = (await request.json()) as { changeId: string; id: string };
          undone.push(body.changeId);
          return HttpResponse.json({ id: body.id }, { status: 202 });
        }),
        http.get("/v1/nests/:nestId/undos/:id", ({ params }) =>
          HttpResponse.json({ id: params.id, state: "complete", undid: "upload-1", steps: [] }),
        ),
      );
      await uploadFiles(file("a.txt"));
      await screen.findByText("Replaced “a.txt” in “samples”");
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      await screen.findByRole("button", { name: "Redo" });
      expect(document.body.textContent).toContain("Restored resources/samples/a.txt");
      expect(undone).toEqual(["upload-1"]);

      act(() => toast.close());
      fireEvent.change(screen.getByTestId("upload-files-input"), {
        target: { files: [file("b.txt")] },
      });
      await screen.findByText("Uploaded “b.txt” to “samples”");
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    },
  );

  describe("with keyboard Undo", () => {
    const nestId = demoAnswers.nest.id;
    const pressUndo = () =>
      fireEvent.keyDown(document.body, { key: "z", code: "KeyZ", ctrlKey: true });
    const recordMove = (changeId: string) =>
      recordChange({
        nestId,
        changeId,
        toastId: `toast-${changeId}`,
        text: "Moved `a` to `b`",
        undoneText: "Moved `b` to `a`",
        original: { kind: "move", from: "a", to: "b", nestName: "Personal" },
      });
    const replaced = () =>
      HttpResponse.json({
        items: [{ name: "a.txt", path: "resources/samples/a.txt", outcome: "replaced" }],
        changeId: "upload-1",
        replaced: ["resources/samples/a.txt"],
      });
    const clash: UploadClash = { name: "a.txt", existing: "file", keepBothName: "a (2).txt" };

    /**
     * Record a move, then pause upload responses until the test calls `finish`. The `undone` array
     * lists the change IDs sent to the undo endpoint.
     */
    function holdUploads(clashes: UploadClash[], answer: () => Response) {
      recordMove("move-1");
      const undone: unknown[] = [];
      let finish = () => {};
      const held = new Promise<void>((resolve) => (finish = resolve));
      let uploads = 0;
      server.use(
        http.post("/v1/nests/:nestId/uploads/clashes", () => HttpResponse.json({ clashes })),
        http.post("/v1/nests/:nestId/uploads", async () => {
          uploads += 1;
          await held;
          return answer();
        }),
        http.post("/v1/nests/:nestId/undos", async ({ request }) => {
          const body = (await request.json()) as { changeId: string; id: string };
          undone.push(body.changeId);
          return HttpResponse.json({ id: body.id }, { status: 202 });
        }),
        http.get("/v1/nests/:nestId/undos/:id", ({ params }) =>
          HttpResponse.json({ id: params.id, state: "complete", undid: "", steps: [] }),
        ),
      );
      return { undone, finish, sending: () => waitFor(() => expect(uploads).toBe(1)) };
    }

    it("waits for a replacement to finish, then undoes it once", firstPageTest, async () => {
      const { undone, finish, sending } = holdUploads([clash], replaced);
      await uploadFiles(file("a.txt"));
      fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
      await sending();
      pressUndo();
      finish();
      await screen.findByRole("button", { name: "Redo" });
      expect(undone).toEqual(["upload-1"]);
      expect(newestStep(nestId, "Redo")?.changeId).not.toBe("move-1");
      expect(newestStep(nestId, "Undo")?.changeId).toBe("move-1");
    });

    /** Choose Replace for `a.txt` and wait for the upload request to reach the test server. */
    async function replaceFile() {
      const held = holdUploads([clash], replaced);
      await uploadFiles(file("a.txt"));
      fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
      await held.sending();
      return held;
    }

    it("undoes a later move while a replacement is still uploading", firstPageTest, async () => {
      const { undone, finish } = await replaceFile();
      recordMove("move-2");
      pressUndo();
      await waitFor(() => expect(undone).toEqual(["move-2"]));
      // With the newer move undone, the next Ctrl+Z waits for the replacement to finish.
      pressUndo();
      await waitFor(() => expect(newestStep(nestId, "Redo")).toBeDefined());
      finish();
      await waitFor(() => expect(undone).toEqual(["move-2", "upload-1"]));
      expect(newestStep(nestId, "Undo")?.changeId).toBe("move-1");
    });

    it(
      "lets a second Ctrl+Z undo a newer move while the first waits for the upload",
      firstPageTest,
      async () => {
        const { undone, finish } = await replaceFile();
        pressUndo();
        await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
        recordMove("move-2");
        pressUndo();
        await waitFor(() => expect(undone).toEqual(["move-2"]));
        recordMove("move-3");
        finish();
        await waitFor(() => expect(undone).toEqual(["move-2", "upload-1"]));
        expect(newestStep(nestId, "Undo")?.changeId).toBe("move-3");
      },
    );

    it(
      "undoes the move before the replacement even when the upload finishes last",
      firstPageTest,
      async () => {
        const { undone, finish } = await replaceFile();
        recordMove("move-2");
        finish();
        await screen.findByText("Replaced “a.txt” in “samples”");
        expect(newestStep(nestId, "Undo")?.changeId).toBe("move-2");
        pressUndo();
        pressUndo();
        await waitFor(() => expect(undone).toEqual(["move-2", "upload-1"]));
      },
    );

    it(
      "undoes the previous move while a new file uploads with Duplicate names set to Replace",
      firstPageTest,
      async () => {
        const { undone, finish, sending } = holdUploads([], () => landed("b.txt"));
        await uploadFilesWith(duplicateNames("replace"), file("b.txt"));
        await sending();
        pressUndo();
        await waitFor(() => expect(undone).toEqual(["move-1"]));
        finish();
        await screen.findByText("Uploaded “b.txt” to “samples”");
      },
    );

    it(
      "leaves the earlier move in place if the replacement fails after Ctrl+Z",
      firstPageTest,
      async () => {
        const { undone, finish, sending } = holdUploads([clash], () =>
          HttpResponse.json({ error: { code: "failed", message: "No room." } }, { status: 500 }),
        );
        await uploadFiles(file("a.txt"));
        fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
        await sending();
        pressUndo();
        finish();
        await screen.findByText(/No room/);
        expect(undone).toEqual([]);
        expect(newestStep(nestId, "Undo")?.changeId).toBe("move-1");
      },
    );

    it("undoes the earlier move while a new file is still uploading", firstPageTest, async () => {
      const { undone, finish, sending } = holdUploads([], () => landed("b.txt"));
      await uploadFiles(file("b.txt"));
      await sending();
      pressUndo();
      await waitFor(() => expect(undone).toEqual(["move-1"]));
      finish();
      await screen.findByText("Uploaded “b.txt” to “samples”");
    });
  });

  describe("the file picker", () => {
    afterEach(() => vi.unstubAllGlobals());

    /** Makes the screen's main pointer a finger (`coarse`) or a mouse. */
    function pointer(coarse: boolean) {
      const matchMedia = window.matchMedia.bind(window);
      vi.stubGlobal("matchMedia", (query: string) =>
        query === "(pointer: coarse)"
          ? Object.defineProperty(matchMedia(query), "matches", { value: coarse })
          : matchMedia(query),
      );
    }

    it("goes straight to the files on a touch screen", firstPageTest, async () => {
      pointer(true);
      renderNido(samples);
      await screen.findByRole("button", { name: "Add" }, firstPage);
      const input = screen.getByTestId<HTMLInputElement>("upload-files-input");
      expect(input.accept).toBe("application/octet-stream");
      expect(input.multiple).toBe(true);
    });

    it("accepts every file with a mouse", firstPageTest, async () => {
      pointer(false);
      renderNido(samples);
      await screen.findByRole("button", { name: "Add" }, firstPage);
      expect(screen.getByTestId<HTMLInputElement>("upload-files-input").accept).toBe("");
    });
  });
});
