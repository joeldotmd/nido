import type { FieldValue, PageFieldChange, PageFieldsAnswer } from "@nido/core/fields-contract";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api-client";
import { collectionKeys } from "./collection-queries";
import {
  isPageFieldChangeOutcome,
  isPageFieldSaveOutcome,
  isPageFieldsAnswer,
  pageFieldKeys,
  useChangePageField,
  usePageFields,
  useSavePageField,
} from "./page-field-queries";
import { createNidoQueryClient } from "./query-client";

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

/** The JSON body of the fetch call at `index`. */
function sentBody(spy: ReturnType<typeof respondInTurn>, index: number): unknown {
  const init = spy.mock.calls[index]?.[1];
  return JSON.parse(String(init?.body));
}

function setup() {
  const queryClient = createNidoQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
}

const FIELDS: PageFieldsAnswer = {
  revision: "r1",
  fields: [
    {
      name: "status",
      definition: {
        name: "status",
        type: "status",
        choices: [{ name: "Done", group: "done", color: null }],
        show: null,
      },
      value: { kind: "choice", choice: "Done" },
    },
    { name: "note", definition: null, value: { kind: "written", written: { a: 1 } } },
  ],
  collection: { path: "tasks", title: "Tasks", fields: ["status"] },
  issues: [{ kind: "field", name: "due", message: "The date can't be read." }],
  cut: false,
};

const start = { path: "Tasks/fix-login.md", seen: "home.7", revision: "r1" };

describe("checks of the fields answers", () => {
  it("takes a date and time, a date range, an email and a phone number", () => {
    const values: FieldValue[] = [
      { kind: "date-time", dateTime: "2027-01-15T14:30" },
      { kind: "date-range", start: "2027-01-15", end: "2027-01-20" },
      { kind: "date-range", start: "2027-01-15", end: null },
      { kind: "email", email: "sam@example.com" },
      { kind: "phone", phone: "+1 555 0100" },
    ];
    for (const value of values) {
      const fields = [{ name: "a", definition: null, value }];
      expect(isPageFieldsAnswer({ ...FIELDS, fields }), value.kind).toBe(true);
    }
    const noEnd = {
      name: "a",
      definition: null,
      value: { kind: "date-range", start: "2027-01-15" },
    };
    expect(isPageFieldsAnswer({ ...FIELDS, fields: [noEnd] })).toBe(false);
  });

  it("takes a page's fields, and refuses a field without a value or a bad definition", () => {
    expect(isPageFieldsAnswer(FIELDS)).toBe(true);
    expect(isPageFieldsAnswer({ ...FIELDS, fields: [{ name: "a", definition: null }] })).toBe(
      false,
    );
    expect(
      isPageFieldsAnswer({
        ...FIELDS,
        fields: [{ name: "a", definition: { name: "a" }, value: { kind: "empty" } }],
      }),
    ).toBe(false);
    expect(isPageFieldsAnswer({ revision: "r1", fields: [] })).toBe(false);
    const { cut: _, ...noCut } = FIELDS;
    expect(isPageFieldsAnswer(noCut)).toBe(false);
    expect(isPageFieldsAnswer({ ...FIELDS, collection: null })).toBe(true);
    expect(isPageFieldsAnswer({ ...FIELDS, collection: { path: "tasks" } })).toBe(false);
  });

  it("takes each save answer and the refusal's reason", () => {
    expect(isPageFieldSaveOutcome({ status: "saved", text: "t", revision: "r2", added: [] })).toBe(
      true,
    );
    expect(
      isPageFieldSaveOutcome({ status: "saved", text: "t", revision: "r2", added: ["Blocked"] }),
    ).toBe(true);
    expect(isPageFieldSaveOutcome({ status: "saved", text: "t", revision: "r2" })).toBe(false);
    expect(isPageFieldSaveOutcome({ status: "read-only", paths: ["Tasks/page.md"] })).toBe(true);
    expect(isPageFieldSaveOutcome({ status: "read-only" })).toBe(false);
    expect(isPageFieldSaveOutcome({ status: "send-start-text", added: [] })).toBe(true);
    expect(isPageFieldSaveOutcome({ status: "refused", reason: "doesnt-fit" })).toBe(true);
    expect(isPageFieldSaveOutcome({ status: "refused" })).toBe(false);
    expect(isPageFieldSaveOutcome({ status: "saved", text: "t" })).toBe(false);
    expect(isPageFieldSaveOutcome({ status: "items-read-only", paths: [] })).toBe(false);
    expect(
      isPageFieldChangeOutcome({ status: "saved", text: "t", revision: "r2", issues: [] }),
    ).toBe(true);
    expect(isPageFieldChangeOutcome({ status: "saved", text: "t", revision: "r2" })).toBe(false);
    expect(isPageFieldChangeOutcome({ status: "refused", reason: "name-taken" })).toBe(true);
    expect(isPageFieldSaveOutcome({ status: "field-changed" })).toBe(false);
    const unreadable = { status: "refused", reason: "unreadable-choice" };
    expect(isPageFieldChangeOutcome(unreadable)).toBe(false);
    expect(isPageFieldChangeOutcome({ ...unreadable, entry: { place: 2, text: null } })).toBe(true);
  });
});

describe("usePageFields", () => {
  it("reads a page's fields by its path", async () => {
    const spy = respondInTurn([200, FIELDS]);
    const { wrapper } = setup();
    const { result } = renderHook(() => usePageFields(nestId, "Tasks/fix login.md"), { wrapper });
    await waitFor(() => expect(structuredClone(result.current.data)).toEqual(FIELDS));
    expect(spy.mock.calls[0]?.[0]).toBe("/v1/nests/home-1/items/fields?path=Tasks%2Ffix+login.md");
  });

  it("fails on an answer of the wrong shape", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response(JSON.stringify({ revision: "r1" }), { status: 200 }),
    );
    const { queryClient, wrapper } = setup();
    // A server error is read again a few times; once is enough here.
    queryClient.setDefaultOptions({ queries: { retry: false } });
    const { result } = renderHook(() => usePageFields(nestId, "Tasks"), { wrapper });
    await waitFor(() => expect(result.current.error).toBeInstanceOf(ApiError));
    expect(result.current.error).toMatchObject({ kind: "server" });
  });
});

describe("useSavePageField", () => {
  it("sends the text it was read at when the file changed since, then saves", async () => {
    const spy = respondInTurn(
      [409, { status: "send-start-text", added: [] }],
      [200, { status: "saved", text: "new", revision: "r2", added: [] }],
    );
    const { queryClient, wrapper } = setup();
    const fields = pageFieldKeys.fields(nestId, "Tasks/fix-login.md");
    const view = collectionKeys.view(nestId, "Tasks", { view: null, today: "2027-01-14" });
    const collectionFields = pageFieldKeys.fields(nestId, "Tasks");
    const sibling = pageFieldKeys.fields(nestId, "Tasks/write-docs");
    const elsewhere = pageFieldKeys.fields(nestId, "Trip");
    for (const key of [fields, collectionFields, sibling, elsewhere]) {
      queryClient.setQueryData(key, FIELDS);
    }
    queryClient.setQueryData(view, {});
    const { result } = renderHook(() => useSavePageField(nestId), { wrapper });
    let answer: unknown;
    await act(async () => {
      answer = await result.current.mutateAsync({
        start: { ...start, text: "old", bom: false },
        name: "status",
        value: "Done",
      });
    });
    expect(answer).toEqual({ status: "saved", text: "new", revision: "r2", added: [] });
    expect(spy.mock.calls[0]?.[0]).toBe("/v1/nests/home-1/items/fields/value");
    expect(sentBody(spy, 0)).toEqual({ ...start, name: "status", value: "Done" });
    expect(sentBody(spy, 1)).toEqual({
      ...start,
      name: "status",
      value: "Done",
      startText: "old",
      startBom: false,
    });
    // The page's fields and its Collection's views are read again, and, as a new choice may
    // have been added to the Collection's field, the fields of the Collection and its items.
    for (const key of [fields, view, collectionFields, sibling]) {
      expect(queryClient.getQueryState(key)?.isInvalidated, JSON.stringify(key)).toBe(true);
    }
    expect(queryClient.getQueryState(elsewhere)?.isInvalidated).toBe(false);
  });

  it("answers the request for the text when it doesn't have it", async () => {
    const spy = respondInTurn([409, { status: "send-start-text", added: [] }]);
    const { wrapper } = setup();
    const { result } = renderHook(() => useSavePageField(nestId), { wrapper });
    let answer: unknown;
    await act(async () => {
      answer = await result.current.mutateAsync({ start, name: "status", value: "Done" });
    });
    expect(answer).toEqual({ status: "send-start-text", added: [] });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("reads the Collection again when a choice was added but the value wasn't saved", async () => {
    respondInTurn([409, { status: "field-changed", added: ["Blocked"] }]);
    const { queryClient, wrapper } = setup();
    const collection = pageFieldKeys.fields(nestId, "Tasks");
    queryClient.setQueryData(collection, FIELDS);
    const { result } = renderHook(() => useSavePageField(nestId), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ start, name: "status", value: "Blocked" });
    });
    expect(queryClient.getQueryState(collection)?.isInvalidated).toBe(true);
  });

  it.each<[string, number, object, object]>([
    [
      "saved",
      200,
      { text: "new", revision: "r2", added: ["Later"] },
      { text: "new", revision: "r2", added: ["Blocked", "Later"] },
    ],
    ["field-changed", 409, { added: [] }, { added: ["Blocked"] }],
    ["start-text-mismatch", 409, {}, {}],
    ["refused", 422, { reason: "doesnt-fit" }, { reason: "doesnt-fit" }],
  ])(
    "keeps a choice the first try added when the next answers %s",
    async (status, code, sent, kept) => {
      respondInTurn(
        [409, { status: "send-start-text", added: ["Blocked"] }],
        [code, { status, ...sent }],
      );
      const { queryClient, wrapper } = setup();
      const collection = pageFieldKeys.fields(nestId, "Tasks");
      queryClient.setQueryData(collection, FIELDS);
      const { result } = renderHook(() => useSavePageField(nestId), { wrapper });
      let answer: unknown;
      await act(async () => {
        answer = await result.current.mutateAsync({
          start: { ...start, text: "old" },
          name: "status",
          value: "Blocked",
        });
      });
      expect(answer).toEqual({ status, ...kept });
      expect(queryClient.getQueryState(collection)?.isInvalidated).toBe(true);
    },
  );

  it("reads the Collection again when the try after a choice was added fails", async () => {
    respondInTurn(
      [409, { status: "send-start-text", added: ["Blocked"] }],
      [500, { error: { code: "internal", message: "Unknown error." } }],
    );
    const { queryClient, wrapper } = setup();
    const collection = pageFieldKeys.fields(nestId, "Tasks");
    queryClient.setQueryData(collection, FIELDS);
    const { result } = renderHook(() => useSavePageField(nestId), { wrapper });
    await act(async () => {
      const save = { start: { ...start, text: "old" }, name: "status", value: "Blocked" };
      await expect(result.current.mutateAsync(save)).rejects.toBeInstanceOf(ApiError);
    });
    expect(queryClient.getQueryState(collection)?.isInvalidated).toBe(true);
  });

  it.each([
    [403, { status: "not-permitted" }],
    [409, { status: "read-only", paths: ["Tasks/write-docs.md"] }],
  ])("reads the Collection again on a %i, as a choice may be added", async (status, refusal) => {
    respondInTurn([status, refusal]);
    const { queryClient, wrapper } = setup();
    const collection = pageFieldKeys.fields(nestId, "Tasks");
    const otherNest = pageFieldKeys.fields("work-1", "Tasks");
    queryClient.setQueryData(collection, FIELDS);
    queryClient.setQueryData(otherNest, FIELDS);
    const { result } = renderHook(() => useSavePageField(nestId), { wrapper });
    let answer: unknown;
    await act(async () => {
      answer = await result.current.mutateAsync({ start, name: "status", value: "Blocked" });
    });
    expect(answer).toEqual(refusal);
    expect(queryClient.getQueryState(collection)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(otherNest)?.isInvalidated).toBe(false);
  });

  it("stops after three requests, and reads the Collection again", async () => {
    const spy = respondInTurn(
      [409, { status: "changed-again" }],
      [409, { status: "changed-again" }],
      [409, { status: "changed-again" }],
      [200, { status: "saved", text: "new", revision: "r2", added: [] }],
    );
    const { queryClient, wrapper } = setup();
    const collection = pageFieldKeys.fields(nestId, "Tasks");
    queryClient.setQueryData(collection, FIELDS);
    const { result } = renderHook(() => useSavePageField(nestId), { wrapper });
    let answer: unknown;
    await act(async () => {
      answer = await result.current.mutateAsync({ start, name: "status", value: "Blocked" });
    });
    expect(answer).toEqual({ status: "changed-again" });
    expect(spy).toHaveBeenCalledTimes(3);
    expect(queryClient.getQueryState(collection)?.isInvalidated).toBe(true);
  });

  it("sends no fourth request when the third asks for the text", async () => {
    const spy = respondInTurn(
      [409, { status: "changed-again" }],
      [409, { status: "changed-again" }],
      [409, { status: "send-start-text", added: [] }],
      [200, { status: "saved", text: "new", revision: "r2", added: [] }],
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useSavePageField(nestId), { wrapper });
    await act(async () => {
      const save = { start: { ...start, text: "old" }, name: "status", value: "Done" };
      expect(await result.current.mutateAsync(save)).toEqual({
        status: "send-start-text",
        added: [],
      });
    });
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it("sends the text with the BOM its file has", async () => {
    const spy = respondInTurn(
      [409, { status: "send-start-text", added: [] }],
      [200, { status: "saved", text: "new", revision: "r2", added: [] }],
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useSavePageField(nestId), { wrapper });
    await act(async () => {
      const read = { ...start, text: "old", bom: true };
      await result.current.mutateAsync({ start: read, name: "status", value: "Done" });
    });
    expect(sentBody(spy, 1)).toMatchObject({ startText: "old", startBom: true });
  });

  it("answers a refusal with its reason", async () => {
    respondInTurn([422, { status: "refused", reason: "doesnt-fit" }]);
    const { queryClient, wrapper } = setup();
    const fields = pageFieldKeys.fields(nestId, "Tasks/fix-login.md");
    queryClient.setQueryData(fields, FIELDS);
    const { result } = renderHook(() => useSavePageField(nestId), { wrapper });
    let answer: unknown;
    await act(async () => {
      answer = await result.current.mutateAsync({ start, name: "status", value: "Blocked" });
    });
    expect(answer).toEqual({ status: "refused", reason: "doesnt-fit" });
    // Nothing was written, so nothing is read again.
    expect(queryClient.getQueryState(fields)?.isInvalidated).toBe(false);
  });

  it("tries again when the file kept changing while it was written", async () => {
    const spy = respondInTurn(
      [409, { status: "changed-again" }],
      [200, { status: "saved", text: "new", revision: "r2", added: [] }],
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useSavePageField(nestId), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ start, name: "status", value: "Done" });
    });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("asks to save a read-only file anyway only when told to", async () => {
    const spy = respondInTurn([200, { status: "saved", text: "new", revision: "r2", added: [] }]);
    const { wrapper } = setup();
    const { result } = renderHook(() => useSavePageField(nestId), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({
        start: { ...start, saveAnyway: true },
        name: "status",
        value: null,
      });
    });
    expect(sentBody(spy, 0)).toEqual({ ...start, saveAnyway: true, name: "status", value: null });
  });

  it("fails on a request the API can't read", async () => {
    respondInTurn([400, { error: { code: "invalid-request", message: "Unable to read it." } }]);
    const { wrapper } = setup();
    const { result } = renderHook(() => useSavePageField(nestId), { wrapper });
    await act(async () => {
      await expect(
        result.current.mutateAsync({ start, name: "status", value: "Done" }),
      ).rejects.toMatchObject({ kind: "refused", code: "invalid-request" });
    });
  });
});

describe("useChangePageField", () => {
  it("sends a change to the page's own fields and answers its issues", async () => {
    const saved = { status: "saved", text: "new", revision: "r2", issues: [] };
    const spy = respondInTurn([200, saved]);
    const { wrapper } = setup();
    const { result } = renderHook(() => useChangePageField(nestId), { wrapper });
    const change: PageFieldChange = { kind: "add", name: "stage", type: "text" };
    let answer: unknown;
    await act(async () => {
      answer = await result.current.mutateAsync({ start, change });
    });
    expect(answer).toEqual(saved);
    expect(spy.mock.calls[0]?.[0]).toBe("/v1/nests/home-1/items/fields/change");
    expect(sentBody(spy, 0)).toEqual({ ...start, change });
  });

  it("reads the page's own Collection views again after a change, not after a refusal", async () => {
    respondInTurn(
      [422, { status: "refused", reason: "name-taken" }],
      [200, { status: "saved", text: "new", revision: "r2", issues: [] }],
    );
    const { queryClient, wrapper } = setup();
    const view = collectionKeys.view(nestId, "Tasks", { view: null, today: "2027-01-14" });
    queryClient.setQueryData(view, {});
    const { result } = renderHook(() => useChangePageField(nestId), { wrapper });
    const change: PageFieldChange = { kind: "add", name: "stage", type: "text" };
    const send = () =>
      act(async () => {
        await result.current.mutateAsync({ start: { ...start, path: "Tasks" }, change });
      });
    await send();
    expect(queryClient.getQueryState(view)?.isInvalidated).toBe(false);
    await send();
    expect(queryClient.getQueryState(view)?.isInvalidated).toBe(true);
  });
});
