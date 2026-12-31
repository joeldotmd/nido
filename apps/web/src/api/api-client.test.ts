import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signInState } from "@/sign-in/sign-in-state";
import { ApiError, apiGet, apiSend, apiSendBytes, KEEPALIVE_LIMIT } from "./api-client";
import { apiConnection } from "./api-connection";
import { isNestList } from "./api-guards";

afterEach(() => {
  vi.restoreAllMocks();
});

function respond(status: number, body?: unknown) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(
      async () => new Response(body === undefined ? null : JSON.stringify(body), { status }),
    );
}

async function failure(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof ApiError)) throw new Error("expected an ApiError");
  return error;
}

describe("apiGet", () => {
  it("returns an answer of the right shape and reports the API live", async () => {
    apiConnection.report("unreachable");
    respond(200, { nests: [] });
    await expect(apiGet("/v1/nests", isNestList)).resolves.toEqual({ nests: [] });
    expect(apiConnection.getState()).toBe("live");
  });

  it("is unreachable when the request fails or the proxy has no API", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    const failed = await failure(apiGet("/v1/nests", isNestList));
    expect(failed).toMatchObject({ kind: "unreachable", status: null, code: null });
    expect(failed.message).toBe("Unable to connect to the server.");
    expect(apiConnection.getState()).toBe("unreachable");

    vi.restoreAllMocks();
    respond(502);
    expect(await failure(apiGet("/v1/nests", isNestList))).toMatchObject({
      kind: "unreachable",
      status: 502,
    });
  });

  it("names each refusal by its status and keeps the API's code, message and details", async () => {
    const lastSeen = { nestId: "n1", lastKnownPath: "a/b.md", nearestExistingParent: "a" };
    respond(404, { error: { code: "item-not-found", ...lastSeen } });
    const missing = await failure(apiGet("/v1/items/x", isNestList));
    expect(missing).toMatchObject({ kind: "not-found", status: 404, code: "item-not-found" });
    expect(missing.details).toEqual({ code: "item-not-found", ...lastSeen });
    expect(missing.message).toBe("Not found.");

    for (const [status, code, message] of [
      [404, "nest-not-found", "Nest not found."],
      [409, "item-changed", "Request refused."],
      [400, "invalid-request", "Request refused."],
      [500, "internal-error", "Unknown error."],
    ] as const) {
      vi.restoreAllMocks();
      respond(status, { error: { code } });
      expect((await failure(apiGet("/v1/nests", isNestList))).message).toBe(message);
    }

    vi.restoreAllMocks();
    respond(409, { error: { code: "item-changed", message: "It changed." } });
    const changed = await failure(apiGet("/v1/nests", isNestList));
    expect(changed).toMatchObject({ kind: "conflict", code: "item-changed" });
    expect(changed.message).toBe("It changed.");

    vi.restoreAllMocks();
    respond(400, { error: { code: "invalid-request" } });
    expect(await failure(apiGet("/v1/nests", isNestList))).toMatchObject({ kind: "refused" });
    expect(apiConnection.getState()).toBe("live");
  });

  it("treats the API's own 503 as a server failure, not a lost connection", async () => {
    respond(503, { error: { code: "catalog-busy" } });
    expect(await failure(apiGet("/v1/nests", isNestList))).toMatchObject({
      kind: "server",
      code: "catalog-busy",
    });
    expect(apiConnection.getState()).toBe("live");
  });

  it("refuses an answer of the wrong shape", async () => {
    respond(200, { nests: "none" });
    expect(await failure(apiGet("/v1/nests", isNestList))).toMatchObject({
      kind: "server",
      status: 200,
    });
  });

  it("passes on a canceled request without reporting a lost connection", async () => {
    apiConnection.report("live");
    const controller = new AbortController();
    controller.abort();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new DOMException("Aborted", "AbortError"));
    await expect(apiGet("/v1/nests", isNestList, { signal: controller.signal })).rejects.toThrow(
      "Aborted",
    );
    expect(apiConnection.getState()).toBe("live");
  });
});

describe("apiSend", () => {
  it("sends the body as JSON", async () => {
    const fetchSpy = respond(200, { nests: [] });
    await apiSend("POST", "/v1/nests", { path: "a" }, isNestList);
    expect(fetchSpy).toHaveBeenCalledWith("/v1/nests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"path":"a"}',
    });
  });

  it("sends with keepalive when asked and the body fits its 64 KB, and as usual when it doesn't", async () => {
    const fetchSpy = respond(200, { nests: [] });
    const keepalive = () => fetchSpy.mock.lastCall?.[1]?.keepalive;
    await apiSend("POST", "/v1/nests", { path: "a" }, isNestList, { keepalive: true });
    expect(keepalive()).toBe(true);
    // Counted in bytes: "é" is two in UTF-8, so this body is a little over the limit.
    const path = "é".repeat(KEEPALIVE_LIMIT / 2);
    await apiSend("POST", "/v1/nests", { path }, isNestList, { keepalive: true });
    expect(keepalive()).toBeUndefined();
    await apiSend("POST", "/v1/nests", { path: "a" }, isNestList);
    expect(keepalive()).toBeUndefined();
  });
});

describe("apiSendBytes", () => {
  /** Stands in for the browser's request, which each test ends by hand. */
  class FakeRequest extends EventTarget {
    static last: FakeRequest;
    upload = new EventTarget();
    status = 0;
    responseText = "";
    sent: unknown[] = [];
    constructor() {
      super();
      FakeRequest.last = this;
    }
    open(...args: unknown[]) {
      this.sent.push(args);
    }
    setRequestHeader(...args: unknown[]) {
      this.sent.push(args);
    }
    send(body: unknown) {
      this.sent.push(body);
    }
    abort() {
      this.end("abort");
    }
    end(event: string, status = 0, body = "") {
      this.status = status;
      this.responseText = body;
      this.dispatchEvent(new Event(event));
      this.dispatchEvent(new Event("loadend"));
    }
  }

  beforeEach(() => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const bytes = new Blob(["abc"], { type: "text/plain" });

  it("sends the bytes as they are, says how much has gone, and checks the answer", async () => {
    const onProgress = vi.fn();
    const sent = apiSendBytes("/v1/x", bytes, isNestList, { onProgress });
    const request = FakeRequest.last;
    expect(request.sent).toEqual([
      ["POST", "/v1/x"],
      ["content-type", "application/octet-stream"],
      bytes,
    ]);
    request.upload.dispatchEvent(new ProgressEvent("progress", { loaded: 1, total: 4 }));
    expect(onProgress).toHaveBeenCalledExactlyOnceWith(0.25);
    request.end("load", 200, JSON.stringify({ nests: [] }));
    await expect(sent).resolves.toEqual({ nests: [] });
  });

  it("fails as the other requests do", async () => {
    const refused = failure(apiSendBytes("/v1/x", bytes, isNestList));
    const error = { code: "too-large", message: "File is larger than 20 MB." };
    FakeRequest.last.end("load", 413, JSON.stringify({ error }));
    expect(await refused).toMatchObject({ kind: "refused", status: 413, ...error });

    const unexpected = failure(apiSendBytes("/v1/x", bytes, isNestList));
    FakeRequest.last.end("load", 200, "not JSON");
    expect(await unexpected).toMatchObject({ kind: "server" });

    const lost = failure(apiSendBytes("/v1/x", bytes, isNestList));
    FakeRequest.last.end("error");
    expect(await lost).toMatchObject({ kind: "unreachable", status: null });
    expect(apiConnection.getState()).toBe("unreachable");
  });

  it("asks you to sign in again when an upload returns 401 not-signed-in", async () => {
    signInState.signedIn();
    const refused = failure(apiSendBytes("/v1/x", bytes, isNestList));
    const error = { code: "not-signed-in", message: "Not signed in." };
    FakeRequest.last.end("load", 401, JSON.stringify({ error }));
    expect(await refused).toMatchObject({ kind: "unreachable", status: 401, ...error });
    expect(signInState.get()).toBe("lost");
    signInState.reset();
  });

  it("stops when it's canceled, and isn't a lost connection then", async () => {
    apiConnection.report("live");
    const controller = new AbortController();
    const canceled = apiSendBytes("/v1/x", bytes, isNestList, { signal: controller.signal });
    controller.abort();
    await expect(canceled).rejects.toBe(controller.signal.reason);
    await expect(
      apiSendBytes("/v1/x", bytes, isNestList, { signal: controller.signal }),
    ).rejects.toBe(controller.signal.reason);
    expect(apiConnection.getState()).toBe("live");
  });
});
