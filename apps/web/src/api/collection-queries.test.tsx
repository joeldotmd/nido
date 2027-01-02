import type {
  CollectionAnswer,
  CollectionChange,
  FieldDefinition,
} from "@nido/core/fields-contract";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  collectionKeys,
  isCollectionChangeOutcome,
  isCollectionAnswer,
  localDay,
  useChangeCollection,
  useCollectionView,
} from "./collection-queries";
import { pageFieldKeys } from "./page-field-queries";
import { createNidoQueryClient } from "./query-client";
import { seenPath, seenWith } from "./readings";

const nestId = "home-1";

afterEach(() => {
  vi.restoreAllMocks();
});

/** Answers each request in turn with the next status and body. */
function respondInTurn(...answers: [number, unknown][]) {
  const spy = vi.spyOn(globalThis, "fetch");
  for (const [status, body] of answers) {
    spy.mockImplementationOnce(async () => new Response(JSON.stringify(body), { status }));
  }
  return spy;
}

function setup() {
  const queryClient = createNidoQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
}

const BOARD = {
  name: "Board",
  layout: "board",
  filter: {
    match: "all",
    parts: [
      { field: "due", op: "is", value: "this-week" },
      { match: "any", parts: [{ field: "status", op: "not-in-group", value: "done" }] },
    ],
  },
  sort: [{ field: "due", order: "ascending" }],
  group: "status",
  show: ["due"],
} satisfies CollectionAnswer["view"];

const define = (name: string, type: FieldDefinition["type"]): FieldDefinition => ({
  name,
  type,
  choices: [],
  show: null,
});

const RUN: CollectionAnswer = {
  collection: { fields: [define("due", "date")], views: [BOARD], issues: [] },
  views: [BOARD],
  view: BOARD,
  run: {
    items: [
      {
        path: "Tasks/fix-login.md",
        title: "Fix login",
        fields: [
          { name: "due", value: { kind: "date", date: "2027-01-13" } },
          { name: "nights", definition: define("nights", "number"), value: { kind: "empty" } },
          { name: "mood", value: { kind: "written", written: "good" } },
        ],
        name: "fix-login.md",
        id: null,
        representation: "standalone-markdown",
        issues: [],
        cut: false,
      },
    ],
    group: {
      field: "status",
      groups: [
        { value: null, choice: null, listed: true, paths: [] },
        {
          value: "Done",
          choice: { name: "Done", group: "done", color: null },
          listed: true,
          paths: ["Tasks/fix-login.md"],
        },
      ],
    },
    needsGroupField: false,
    dates: null,
    needsDateField: false,
  },
  issues: [],
};

const start = { path: "Tasks", seen: "home.7", revision: "r1" };

describe("checks of the Collection answers", () => {
  it("takes a calendar's and a timeline's dates, and refuses broken ones", () => {
    const dates = {
      fields: ["start", "due"],
      placed: [{ path: "Tasks/fix-login.md", first: "2027-01-11", last: "2027-01-13" }],
      undated: ["Tasks/write-docs.md"],
    };
    const dated = (view: object, run: object = { dates }) => ({
      ...RUN,
      view: { ...BOARD, ...view },
      run: { ...RUN.run, ...run },
    });
    expect(isCollectionAnswer(dated({ layout: "calendar", date: "due" }))).toBe(true);
    expect(isCollectionAnswer(dated({ layout: "timeline", dates: ["start", "due"] }))).toBe(true);
    const missing = { dates: null, needsDateField: true };
    expect(isCollectionAnswer(dated({ layout: "calendar" }, missing))).toBe(true);
    expect(isCollectionAnswer(dated({ layout: "calendar", date: 3 }))).toBe(false);
    expect(isCollectionAnswer(dated({ layout: "timeline", dates: "due" }))).toBe(false);
    const broken = { dates: { ...dates, placed: [{ path: "Tasks/fix-login.md" }] } };
    expect(isCollectionAnswer(dated({ layout: "calendar" }, broken))).toBe(false);
    expect(isCollectionAnswer(dated({}, { needsDateField: undefined }))).toBe(false);
  });

  it("takes a gallery's cards and its pictures setting, and refuses broken ones", () => {
    const gallery = (card: unknown, view: object = {}) => ({
      ...RUN,
      view: { ...BOARD, layout: "gallery", ...view },
      run: { ...RUN.run, items: RUN.run.items.map((item) => ({ ...item, card })) },
    });
    expect(isCollectionAnswer(gallery({ picture: "Tasks/a.png", text: null }))).toBe(true);
    expect(isCollectionAnswer(gallery({ picture: null, text: "First words" }))).toBe(true);
    expect(isCollectionAnswer(gallery(undefined, { picture: false }))).toBe(true);
    expect(isCollectionAnswer(gallery({ picture: 3, text: null }))).toBe(false);
    expect(isCollectionAnswer(gallery(undefined, { picture: "off" }))).toBe(false);
  });

  it("takes a view's run, a page that isn't a Collection yet, and refuses a broken one", () => {
    expect(isCollectionAnswer(RUN)).toBe(true);
    expect(isCollectionAnswer({ ...RUN, collection: null })).toBe(true);
    expect(isCollectionAnswer({ ...RUN, run: { ...RUN.run, group: null } })).toBe(true);
    expect(isCollectionAnswer({ ...RUN, view: { ...BOARD, layout: "grid" } })).toBe(false);
    const hiding = (hiddenGroups: unknown) => ({ ...RUN, view: { ...BOARD, hiddenGroups } });
    expect(isCollectionAnswer(hiding(["Done", null]))).toBe(true);
    expect(isCollectionAnswer(hiding("Done"))).toBe(false);
    expect(
      isCollectionAnswer({
        ...RUN,
        run: { ...RUN.run, group: { field: "status", groups: [{ value: "Done" }] } },
      }),
    ).toBe(false);
    expect(
      isCollectionAnswer({ ...RUN, run: { ...RUN.run, items: [{ path: "a", title: "A" }] } }),
    ).toBe(false);
  });

  it("takes each change answer, with the read-only items and a bad view's issues", () => {
    expect(
      isCollectionChangeOutcome({
        status: "saved",
        text: "t",
        revision: "r2",
        issues: [],
        view: "Board (2)",
        skipped: [{ path: "Tasks/a.md", reason: "unreadable" }],
        blocks: null,
      }),
    ).toBe(true);
    // A renamed or removed view, with the other pages' blocks that list it written or skipped.
    const renamed = {
      status: "saved",
      text: "t",
      revision: "r2",
      issues: [],
      view: null,
      skipped: [],
    };
    const blocks = {
      updated: ["home.md"],
      skipped: [{ path: "a.md", reason: "read-only" }],
      checked: true,
    };
    expect(isCollectionChangeOutcome({ ...renamed, blocks })).toBe(true);
    expect(isCollectionChangeOutcome({ ...renamed, blocks: { updated: ["home.md"] } })).toBe(false);
    expect(isCollectionChangeOutcome({ ...renamed, blocks: { updated: [], skipped: [] } })).toBe(
      false,
    );
    expect(isCollectionChangeOutcome(renamed)).toBe(false);
    expect(isCollectionChangeOutcome({ status: "items-read-only", paths: ["Tasks/a.md"] })).toBe(
      true,
    );
    expect(isCollectionChangeOutcome({ status: "items-read-only" })).toBe(false);
    expect(isCollectionChangeOutcome({ status: "items-have-choice", paths: ["Tasks/a.md"] })).toBe(
      true,
    );
    expect(isCollectionChangeOutcome({ status: "items-have-choice" })).toBe(false);
    expect(
      isCollectionChangeOutcome({
        status: "refused",
        reason: "bad-view",
        issues: [{ kind: "view", name: "Board", message: "No such field." }],
      }),
    ).toBe(true);
    expect(isCollectionChangeOutcome({ status: "refused", reason: "bad-view" })).toBe(false);
    expect(isCollectionChangeOutcome({ status: "refused", reason: "no-such-view" })).toBe(true);
    expect(
      isCollectionChangeOutcome({ status: "saved", text: "t", revision: "r2", issues: [] }),
    ).toBe(false);
  });
});

describe("localDay", () => {
  it("gives the reader's own date, not the UTC one", () => {
    expect(localDay(new Date(2027, 0, 4, 23, 30))).toBe("2027-01-04");
    expect(localDay(new Date(2027, 11, 31, 0, 5))).toBe("2027-12-31");
  });
});

describe("useCollectionView", () => {
  it("reads a Collection's view on the reader's day", async () => {
    const spy = respondInTurn([200, RUN], [200, RUN]);
    const { wrapper } = setup();
    const first = renderHook(
      () => useCollectionView(nestId, "Tasks", { view: "Board", today: "2027-01-14" }),
      { wrapper },
    );
    await waitFor(() => expect(first.result.current.data).toBeDefined());
    renderHook(() => useCollectionView(nestId, "My tasks", { view: null, today: "2027-01-14" }), {
      wrapper,
    });
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(2));
    expect(spy.mock.calls.map(([url]) => url)).toEqual([
      "/v1/nests/home-1/items/collection?path=Tasks&today=2027-01-14&view=Board",
      "/v1/nests/home-1/items/collection?path=My+tasks&today=2027-01-14",
    ]);
  });
});

describe("a view's items", () => {
  it("and its run have the reading their answer came with", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json(RUN, { headers: { "nido-move-count": "home.7" } }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(
      () => useCollectionView(nestId, "Tasks", { view: null, today: "2027-01-14" }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.data).toBeDefined());
    const { run } = result.current.data ?? {};
    expect(run && seenWith(run, "Tasks").seen).toBe("home.7");
    expect(run?.items[0] && seenPath(run.items[0]).seen).toBe("home.7");
  });

  it("have the Collection's definitions, else their own, else none", async () => {
    respondInTurn([200, RUN]);
    const { wrapper } = setup();
    const { result } = renderHook(
      () => useCollectionView(nestId, "Tasks", { view: null, today: "2027-01-14" }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.data).toBeDefined());
    const fields = result.current.data?.run.items[0]?.fields ?? [];
    expect(fields.map(({ name, definition }) => [name, definition?.type ?? null])).toEqual([
      ["due", "date"],
      ["nights", "number"],
      ["mood", null],
    ]);
  });
});

describe("useChangeCollection", () => {
  it("answers which items are read-only, and saves them when told to", async () => {
    const saved = {
      status: "saved",
      text: "t",
      revision: "r2",
      issues: [],
      view: null,
      skipped: [],
      blocks: null,
    };
    const spy = respondInTurn(
      [409, { status: "items-read-only", paths: ["Tasks/a.md"] }],
      [200, saved],
    );
    const { queryClient, wrapper } = setup();
    const view = collectionKeys.view(nestId, "Tasks", { view: null, today: "2027-01-14" });
    const itemFields = pageFieldKeys.fields(nestId, "Tasks/a.md");
    const elsewhere = pageFieldKeys.fields(nestId, "Inbox/a.md");
    for (const key of [view, itemFields, elsewhere]) queryClient.setQueryData(key, {});
    const { result } = renderHook(() => useChangeCollection(nestId), { wrapper });
    const change: CollectionChange = {
      kind: "field",
      change: { kind: "rename", name: "status", to: "state" },
    };
    let asked: unknown;
    await act(async () => {
      asked = await result.current.mutateAsync({ start, change });
    });
    expect(asked).toEqual({ status: "items-read-only", paths: ["Tasks/a.md"] });
    expect(queryClient.getQueryState(view)?.isInvalidated).toBe(false);

    let answer: unknown;
    await act(async () => {
      answer = await result.current.mutateAsync({ start: { ...start, saveAnyway: true }, change });
    });
    expect(answer).toEqual(saved);
    expect(spy.mock.calls[1]?.[0]).toBe("/v1/nests/home-1/items/collection/change");
    expect(JSON.parse(String(spy.mock.calls[1]?.[1]?.body))).toEqual({
      ...start,
      saveAnyway: true,
      change,
    });
    // The views and the fields of its items are read again; another folder's aren't.
    expect(queryClient.getQueryState(view)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(itemFields)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(elsewhere)?.isInvalidated).toBe(false);
  });
});
