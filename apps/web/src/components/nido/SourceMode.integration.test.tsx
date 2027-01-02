import { compactId } from "@nido/core/addresses";
import type { TextRead } from "@nido/core/content-contract";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ComponentProps, ComponentType } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { demoAnswers } from "@/demo/demo-answers";
import { stubElementSize } from "@/test/element-size";
import { server } from "@/test/msw-server";
import { renderNido } from "@/test/render-nido";
import type { SourceViewer } from "./SourceViewer";
import { forgetTabPlaces } from "./tab-places";

// Loading the editor after a text read can slow down later tests on busy machines.
// Mock it here and test the real viewer in e2e/journeys/browse.e2e.ts.
// Only the test that sets `real` draws the real one.
const viewer = vi.hoisted(() => ({ real: null as ComponentType<SourceViewerProps> | null }));
vi.mock("./source-viewer-loader", () => ({
  loadSourceViewer: async () => ({
    SourceViewer: (props: SourceViewerProps) =>
      viewer.real ? <viewer.real {...props} /> : <pre data-line={props.line}>{props.source}</pre>,
  }),
}));

type SourceViewerProps = ComponentProps<typeof SourceViewer>;

const nest = `/n/Personal-${compactId(demoAnswers.nest.id)}`;
// The defaults, 5 and 50 of the settings' 1,048,576-byte MB.
const limits = { warnAboveBytes: 5 * 1_048_576, downloadOnlyAboveBytes: 50 * 1_048_576 };

/** Answers every text read with `answer(force)`, and records the paths and `force` flags asked. */
function answerText(answer: (force: boolean) => TextRead) {
  const asked: { path: string | null; force: boolean }[] = [];
  server.use(
    http.get("/v1/nests/:nestId/items/text", ({ request }) => {
      const url = new URL(request.url);
      const force = url.searchParams.get("force") === "true";
      asked.push({ path: url.searchParams.get("path"), force });
      return HttpResponse.json(answer(force));
    }),
  );
  return asked;
}

const openSource = (path: string) =>
  renderNido(`${nest}/open?path=${encodeURIComponent(path)}&mode=source`);

afterEach(() => {
  cleanup();
  viewer.real = null;
  forgetTabPlaces();
  localStorage.clear();
  sessionStorage.clear();
});

describe("Source", () => {
  it("asks before opening a large file, then reads it with force", async () => {
    const asked = answerText((force) =>
      force
        ? { kind: "text", text: "export {};\n", size: 12_000_000, revision: "r" }
        : { kind: "large", size: 12_000_000, limits },
    );
    openSource("resources/samples/script.ts");
    // The first render draws the whole app between four requests made one after another. It's all
    // CPU work: 0.6s on a core of its own, but 6.2s with nine processes sharing one core, where the
    // default 4s failed. 10s covers that and keeps the test under its 30s limit.
    expect(
      await screen.findByText(
        "This file is over the warning limit (5 MB). Opening it may be slow.",
        {},
        { timeout: 10_000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Download" })).toHaveAttribute(
      "href",
      expect.stringContaining("download=1"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Open anyway" }));
    await waitFor(() =>
      expect(asked).toContainEqual({ path: "resources/samples/script.ts", force: true }),
    );
    expect(screen.queryByRole("button", { name: "Open anyway" })).not.toBeInTheDocument();
    expect(await screen.findByText("export {};")).toBeInTheDocument();
  });

  it("still opens a large file anyway when its tab shows again", async () => {
    stubElementSize();
    const asked = answerText((force) =>
      force
        ? { kind: "text", text: "export {};\n", size: 12_000_000, revision: "r" }
        : { kind: "large", size: 12_000_000, limits },
    );
    openSource("resources/samples/script.ts");
    fireEvent.click(
      await screen.findByRole("button", { name: "Open anyway" }, { timeout: 10_000 }),
    );
    expect(await screen.findByText("export {};")).toBeInTheDocument();

    // Another tab, then back: the file is read with force again, without asking.
    const explorer = await screen.findByRole("navigation", { name: "Explorer" });
    fireEvent(
      await within(explorer).findByRole("button", { name: "resources" }),
      new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
    );
    expect(
      await screen.findByRole("tab", { name: /resources/, selected: true }),
    ).toBeInTheDocument();
    asked.length = 0;
    fireEvent.click(screen.getByRole("tab", { name: /script\.ts/ }));
    expect(await screen.findByText("export {};")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open anyway" })).not.toBeInTheDocument();
    expect(asked.every(({ force }) => force)).toBe(true);
  });

  it("gives the viewer the line in the address", async () => {
    answerText(() => ({ kind: "text", text: "export {};", size: 10, revision: "r" }));
    renderNido(`${nest}/open?path=resources%2Fsamples%2Fscript.ts#L12`);
    const text = await screen.findByText("export {};", {}, { timeout: 10_000 });
    expect(text).toHaveAttribute("data-line", "12");
  });

  it.each([
    ["at another line", "#L5"],
    ["without a line", ""],
    ["at the same line", "#L2"],
  ])("keeps the place in each file's tab, with the second opened %s", async (_name, hash) => {
    const { EditorView } = await import("@codemirror/view");
    viewer.real = (await import("./SourceViewer")).SourceViewer;
    stubElementSize();
    server.use(
      http.get("/v1/nests/:nestId/items/text", ({ request }) => {
        const name = new URL(request.url).searchParams.get("path");
        const text = `${name}\n`.repeat(50);
        return HttpResponse.json({ kind: "text", text, size: text.length, revision: "r" });
      }),
    );
    const shown = async (name: string) => {
      let view: InstanceType<typeof EditorView> | null = null;
      await waitFor(
        () => {
          view = EditorView.findFromDOM(screen.getByLabelText("Source viewer"));
          expect(view?.state.doc.line(1).text).toContain(name);
        },
        { timeout: 10_000 },
      );
      return view!;
    };
    const lineIn = async (name: string) => {
      const { state } = await shown(name);
      return state.doc.lineAt(state.selection.main.head).number;
    };
    const moveTo = async (name: string, line: number) => {
      const view = await shown(name);
      view.dispatch({ selection: { anchor: view.state.doc.line(line).from } });
    };
    // Each file opens at its line, or none, and then the reader moves on.
    const router = renderNido(`${nest}/open?path=resources%2Fsamples%2Fscript.ts#L2`);
    await waitFor(async () => expect(await lineIn("script.ts")).toBe(2), { timeout: 10_000 });
    await moveTo("script.ts", 30);
    const explorer = screen.getByRole("navigation", { name: "Explorer" });
    fireEvent(
      await within(explorer).findByRole("button", { name: "notes.txt" }),
      new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }),
    );
    await shown("notes.txt");
    if (hash) {
      await router.navigate({ href: router.state.location.href + hash });
      await waitFor(async () => expect(await lineIn("notes.txt")).toBe(Number(hash.slice(2))));
    }
    await moveTo("notes.txt", 40);

    for (const [name, line] of [
      ["script.ts", 30],
      ["notes.txt", 40],
      ["script.ts", 30],
    ] as const) {
      fireEvent.click(screen.getByRole("tab", { name: new RegExp(name) }));
      await screen.findByRole("tab", { name: new RegExp(name), selected: true });
      expect(await lineIn(name)).toBe(line);
    }
  });

  it("offers only Download for a file above the download-only limit, which it names", async () => {
    answerText(() => ({ kind: "too-large", size: 60_000_000, limits }));
    openSource("resources/samples/script.ts");
    expect(await screen.findByText("File too large.", {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(screen.getByText("File size: 60 MB")).toBeInTheDocument();
    expect(screen.getByText("Download-only limit: 50 MB")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Download" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open anyway" })).not.toBeInTheDocument();
  });

  it("includes the page’s reading in the download link for `page.md`", async () => {
    answerText(() => ({ kind: "too-large", size: 60_000_000, limits }));
    openSource("resources/manual-page");
    const download = await screen.findByRole("link", { name: "Download" }, { timeout: 10_000 });
    const url = new URL(download.getAttribute("href") ?? "", "http://localhost");
    expect(url.searchParams.get("path")).toBe("resources/manual-page/page.md");
    expect(url.searchParams.get("seen")).toBe("demo.0");
  });

  it("reads a Page folder's page.md", async () => {
    const asked = answerText(() => ({ kind: "binary", size: 3 }));
    openSource("projects/general-project");
    expect(
      await screen.findByText("This file isn't text.", {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(asked).toEqual([{ path: "projects/general-project/page.md", force: false }]);
  });

  it("says when the file can't be read, and reads it again", async () => {
    let reads = 0;
    // A missing file isn't tried again on its own, so only Try again reads it twice.
    server.use(
      http.get("/v1/nests/:nestId/items/text", () => {
        reads += 1;
        return HttpResponse.json(
          { error: { code: "not-found", message: "No such file." } },
          { status: 404 },
        );
      }),
    );
    openSource("resources/samples/script.ts");
    expect(await screen.findByRole("alert", {}, { timeout: 10_000 })).toHaveTextContent(
      "File not found.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(reads).toBe(2));
  });

  it("replaces the old text with an error and lets you retry a failed reload", async () => {
    answerText(() => ({ kind: "text", text: "export {};\n", size: 11, revision: "r" }));
    const { queryClient } = openSource("resources/samples/script.ts");
    expect(await screen.findByText("export {};", {}, { timeout: 10_000 })).toBeInTheDocument();

    server.use(
      http.get("/v1/nests/:nestId/items/text", () =>
        HttpResponse.json({ error: { code: "internal", message: "No." } }, { status: 500 }),
      ),
    );
    void queryClient.invalidateQueries();
    expect(await screen.findByRole("alert", {}, { timeout: 10_000 })).toHaveTextContent(
      "The file couldn't be loaded.",
    );
    expect(screen.queryByText("export {};")).not.toBeInTheDocument();

    answerText(() => ({ kind: "text", text: "export default 1;\n", size: 18, revision: "s" }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("export default 1;")).toBeInTheDocument();
  });
});
