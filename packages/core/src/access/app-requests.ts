import { z } from "zod";
import type { AppRequest } from "../content/content-contract.js";
import { createSignInCode } from "./access-secrets.js";

const HOUR_MS = 60 * 60_000;
const OPEN_MS = 24 * HOUR_MS;
const QUIET_AFTER_NO_MS = HOUR_MS;

export const SavedRequestSchema = z.object({
  /** Finds the request. Answering it takes a signed-in browser, so the code is no secret. */
  code: z.string(),
  askedAt: z.number(),
  answer: z.object({ allowed: z.boolean(), at: z.number() }).nullable(),
});
/** The last time an app asked to make changes, kept after the answer so its link still works. */
export type SavedRequest = z.infer<typeof SavedRequestSchema>;

type AskingApp = { name: string; rights: readonly string[]; request: SavedRequest | null };

export const canMakeChanges = ({ rights }: Pick<AskingApp, "rights">): boolean =>
  rights.some((right) => right !== "read");

export const newRequest = (now: number): SavedRequest => ({
  code: createSignInCode().replace("-", "").toLowerCase(),
  askedAt: now,
  answer: null,
});

export const isWaiting = ({ request }: Pick<AskingApp, "request">, now: number): boolean =>
  request !== null && request.answer === null && now - request.askedAt < OPEN_MS;

export const wasJustDeclined = (request: SavedRequest | null, now: number): boolean =>
  request?.answer?.allowed === false && now - request.answer.at < QUIET_AFTER_NO_MS;

/** An answered link shows what the app can do now, which may have changed since the answer. */
export function requestStatus(app: AskingApp, now: number): AppRequest {
  if (canMakeChanges(app)) return { status: "allowed", app: app.name };
  if (app.request?.answer) return { status: "denied", app: app.name };
  return { status: isWaiting(app, now) ? "waiting" : "expired", app: app.name };
}
