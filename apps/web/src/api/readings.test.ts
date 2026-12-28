import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import { server } from "@/test/msw-server";
import { demoItem } from "../../.storybook/demo-items";
import { ApiError } from "./api-client";
import { readAgain } from "./read-again";
import {
  forgetReadings,
  freshPath,
  markRead,
  seenPath,
  withFreshPaths,
  type SeenPath,
} from "./readings";

const nestId = "nest-1";

const summary = (path: string, id: string | null = null) => ({
  ...demoItem("resources/samples"),
  id,
  path,
  name: path.split("/").at(-1) ?? path,
});

const refusal = (code: string) => {
  const message =
    code === "item-gone"
      ? "The original item is no longer here. Refresh the list."
      : "This view is out of date. Try again.";
  return new ApiError("conflict", 409, { code, message }, message);
};

const refusedAnswer = (code: string) =>
  HttpResponse.json(
    { error: { code, message: "This view is out of date. Try again." } },
    { status: 409 },
  );

afterEach(() => forgetReadings());

describe("Sending paths with their readings", () => {
  it("sends a row's path and reading as they are, whatever newer answers came since", async () => {
    // A higher count from another Nest must leave this row’s path and reading unchanged.
    const row = markRead(summary("b/one.txt"), "run.3");
    markRead(summary("other/x"), "run.9");
    const sent: SeenPath[][] = [];
    await withFreshPaths(nestId, [seenPath(row)], readAgain, async (paths) => {
      sent.push(paths);
    });
    expect(sent).toEqual([[{ path: "b/one.txt", seen: "run.3", id: null }]]);
  });

  it("changes no path when a late answer from before a restart arrives", async () => {
    const row = markRead(summary("in/untitled"), "B.0");
    // A late title response from run A must leave the row from run B unchanged.
    markRead({ path: "in/trip", moved: true }, "A.6");
    expect(freshPath(nestId, seenPath(row))).toEqual({
      path: "in/untitled",
      seen: "B.0",
      id: null,
    });
  });

  it("sends nothing again on its own after a refusal", async () => {
    server.use(
      http.get("/v1/nests/:nestId/items/by-path", () =>
        HttpResponse.json(summary("a/rack"), { headers: { "nido-move-count": "run.5" } }),
      ),
    );
    let tries = 0;
    const send = withFreshPaths(nestId, [{ path: "a/shelf", seen: "run.1" }], readAgain, () => {
      tries += 1;
      return Promise.reject(refusal("reading-stale"));
    });
    await expect(send).rejects.toMatchObject({ code: "reading-stale" });
    expect(tries).toBe(1);
  });
});

describe("Reading a path again after a refusal", () => {
  it("reads a trashed tab's folder by path, without a reading after a restart", async () => {
    const asked: Record<string, string | null>[] = [];
    server.use(
      http.get("/v1/nests/:nestId/items/by-path", ({ request }) => {
        const url = new URL(request.url);
        asked.push({ path: url.searchParams.get("path"), seen: url.searchParams.get("seen") });
        if (url.searchParams.has("seen")) return refusedAnswer("reading-stale");
        return HttpResponse.json(summary("in"), { headers: { "nido-move-count": "B.0" } });
      }),
    );
    const folder: SeenPath = { path: "in", seen: "A.4", id: null };
    const sent: SeenPath[][] = [];
    const create = () =>
      withFreshPaths(nestId, [folder], readAgain, async (paths) => {
        sent.push(paths);
        if (sent.length === 1) throw refusal("reading-stale");
      });
    await expect(create()).rejects.toMatchObject({ code: "reading-stale" });
    await create();
    expect(asked).toEqual([
      { path: "in", seen: "A.4" },
      { path: "in", seen: null },
    ]);
    expect(sent).toEqual([[folder], [{ path: "in", seen: "B.0", id: null }]]);
  });

  it("lets an open dialog's second Create send the folder read again by its ID", async () => {
    server.use(
      http.get("/v1/items/:id", () =>
        HttpResponse.json(
          { nestId, summary: summary("projects/rack", "folder-1"), ancestorPaths: ["projects"] },
          { headers: { "nido-move-count": "run.7" } },
        ),
      ),
    );
    // Keep the dialog open with its original location across both attempts.
    const location: SeenPath = { path: "projects/shelf", seen: "run.2", id: "folder-1" };
    const sent: SeenPath[][] = [];
    const create = () =>
      withFreshPaths(nestId, [location], readAgain, async (paths) => {
        sent.push(paths);
        if (sent.length === 1) throw refusal("reading-stale");
      });
    await expect(create()).rejects.toMatchObject({ code: "reading-stale" });
    await create();
    expect(sent[1]).toEqual([{ path: "projects/rack", seen: "run.7", id: "folder-1" }]);
  });

  it("says the item is gone when its ID no longer reads", async () => {
    server.use(
      http.get("/v1/items/:id", () =>
        HttpResponse.json({ error: { code: "not-found", message: "" } }, { status: 404 }),
      ),
    );
    const send = withFreshPaths(
      nestId,
      [{ path: "a/shelf", seen: "run.1", id: "gone-1" }],
      readAgain,
      () => Promise.reject(refusal("item-gone")),
    );
    await expect(send).rejects.toMatchObject({ code: "item-gone", status: 404 });
  });
});
