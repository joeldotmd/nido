import type { ApiErrorBody } from "@nido/core/content-contract";
import { signInState } from "@/sign-in/sign-in-state";
import { markPosition } from "./answer-positions";
import { apiConnection } from "./api-connection";
import { isApiErrorBody, type Guard } from "./api-guards";

/**
 * Treat 401 `not-signed-in` like a lost connection so saves can wait for sign-in. Proxy
 * errors 502–504 without an API answer also count as `unreachable`. Other 4xx responses
 * except 404 and 409 are `refused`. API 5xx responses and malformed answers are `server`.
 */
export type ApiErrorKind = "unreachable" | "refused" | "not-found" | "conflict" | "server";

/** The API uses this reply when a request fails validation without a more specific reason. */
export const INVALID_REQUEST = "Invalid request.";

/** A request that failed. `message` is the API's own when it sent one. */
export class ApiError extends Error {
  override name = "ApiError";

  constructor(
    readonly kind: ApiErrorKind,
    /** Null when no answer came back. */
    readonly status: number | null,
    /** The API's error answer, with its `code` and any details; null when it sent none. */
    readonly details: ApiErrorBody["error"] | null,
    message: string,
    /** The response's `nido-move-count` header, or `null` if absent. */
    readonly reading: string | null = null,
  ) {
    super(
      details?.message === INVALID_REQUEST
        ? "The server rejected the request."
        : (details?.message ?? message),
    );
  }

  get code(): string | null {
    return this.details?.code ?? null;
  }
}

export const NOT_SIGNED_IN = "not-signed-in";
const SIGN_IN_ROUTE = "/v1/sign-in";

function errorKind(status: number): ApiErrorKind {
  if (status === 404) return "not-found";
  if (status === 409) return "conflict";
  return status >= 500 ? "server" : "refused";
}

/** Fallback when the API omits the error message. Callers can still read `ApiError.status`. */
function errorMessage(kind: ApiErrorKind, code?: string): string {
  if (kind === "not-found") return code === "nest-not-found" ? "Nest not found." : "Not found.";
  return kind === "server" ? "Unknown error." : "Request refused.";
}

/**
 * Statuses whose body is an answer, not an error, when the guard accepts it, such as a save's 409.
 */
type Answers = { answers?: readonly number[] };

async function request<T>(
  path: string,
  init: RequestInit,
  guard: Guard<T>,
  options: Answers = {},
): Promise<T> {
  return (await requestLabelled(path, init, guard, options)).body;
}

/**
 * The response body and the value of `nido-move-count`. The label is null if the header is missing.
 */
export type Labelled<T> = { body: T; label: string | null };

async function requestLabelled<T>(
  path: string,
  init: RequestInit,
  guard: Guard<T>,
  { answers = [] }: Answers = {},
): Promise<Labelled<T>> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    // A canceled query isn't a lost connection.
    if (init.signal?.aborted) throw error;
    apiConnection.report("unreachable");
    throw new ApiError("unreachable", null, null, "Unable to connect to the server.");
  }
  const body: unknown = await response.json().catch(() => undefined);
  const label = response.headers.get("nido-move-count");
  return {
    body: markPosition(
      checkedAnswer(path, response.status, body, guard, answers, label),
      response.headers.get("nido-change-position"),
    ),
    label,
  };
}

/**
 * Fetch and upload responses share the same sign-in checks.
 * Returns the validated body or throws an `ApiError`.
 */
function checkedAnswer<T>(
  path: string,
  status: number,
  body: unknown,
  guard: Guard<T>,
  answers: readonly number[] = [],
  label: string | null = null,
): T {
  const details = isApiErrorBody(body) ? body.error : null;
  // The dev and preview proxy answers 502–504 without the API's error body when it isn't running.
  if (!details && status >= 502 && status <= 504) {
    apiConnection.report("unreachable");
    throw new ApiError("unreachable", status, null, "Unable to connect to the server.");
  }
  if (status === 401 && details?.code === NOT_SIGNED_IN) {
    signInState.refused();
    apiConnection.report("unreachable");
    throw new ApiError("unreachable", status, details, "Not signed in.");
  }
  const ok = status >= 200 && status <= 299;
  if (ok && path !== SIGN_IN_ROUTE) signInState.answered();
  apiConnection.report("live");
  if (!ok && !(answers.includes(status) && guard(body))) {
    const kind = errorKind(status);
    throw new ApiError(kind, status, details, errorMessage(kind, details?.code), label);
  }
  if (!guard(body)) {
    throw new ApiError("server", status, null, "Invalid response from the server.");
  }
  return body;
}

/** Reads `path` (starting `/v1/`) through the dev and preview proxy in `vite.config.ts`. */
export function apiGet<T>(
  path: string,
  guard: Guard<T>,
  { signal }: { signal?: AbortSignal } = {},
): Promise<T> {
  return request(path, { signal }, guard);
}

/** Like `apiGet`, but also returns the `nido-move-count` header. */
export function apiGetLabelled<T>(
  path: string,
  guard: Guard<T>,
  { signal }: { signal?: AbortSignal } = {},
): Promise<Labelled<T>> {
  return requestLabelled(path, { signal }, guard);
}

/** Like `apiSend`, but also returns the `nido-move-count` header. */
export function apiSendLabelled<T>(
  method: "POST",
  path: string,
  body: object,
  guard: Guard<T>,
): Promise<Labelled<T>> {
  const init: RequestInit = {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
  return requestLabelled(path, init, guard);
}

/** The most a `keepalive` request may send: the Fetch standard's limit on its body. */
export const KEEPALIVE_LIMIT = 64 * 1024;

/**
 * A status in `answers` is an answer only when its body passes `guard`. `keepalive` lets the
 * request outlive the page, but a body over 64 KB goes without it because the browser would refuse
 * it.
 */
export function apiSend<T>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  body: object,
  guard: Guard<T>,
  { keepalive = false, ...options }: Answers & { keepalive?: boolean } = {},
): Promise<T> {
  const json = JSON.stringify(body);
  const init: RequestInit = { method, headers: { "content-type": "application/json" }, body: json };
  if (keepalive && new TextEncoder().encode(json).length <= KEEPALIVE_LIMIT) init.keepalive = true;
  return request(path, init, guard, options);
}

/** Sends `form` as `multipart/form-data`, in the order its fields were added. */
export function apiSendForm<T>(path: string, form: FormData, guard: Guard<T>): Promise<T> {
  return request(path, { method: "POST", body: form }, guard);
}

/**
 * Posts `bytes` as they are. It uses `XMLHttpRequest`, because `fetch` can't say how much it has
 * sent. `onProgress` gets that from 0 to 1.
 */
export function apiSendBytes<T>(
  path: string,
  bytes: Blob,
  guard: Guard<T>,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (sent: number) => void } = {},
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    request.open("POST", path);
    request.setRequestHeader("content-type", "application/octet-stream");
    if (onProgress) {
      request.upload.addEventListener("progress", ({ loaded, total }) => {
        if (total > 0) onProgress(loaded / total);
      });
    }
    request.addEventListener("load", () => {
      let body: unknown;
      try {
        body = JSON.parse(request.responseText);
      } catch {
        body = undefined;
      }
      try {
        resolve(checkedAnswer(path, request.status, body, guard));
      } catch (error) {
        reject(error);
      }
    });
    request.addEventListener("error", () => {
      apiConnection.report("unreachable");
      reject(new ApiError("unreachable", null, null, "Unable to connect to the server."));
    });
    request.addEventListener("abort", () => reject(signal?.reason));
    request.addEventListener("loadend", () => signal?.removeEventListener("abort", abort));
    signal?.addEventListener("abort", abort);
    request.send(bytes);
  });
}
