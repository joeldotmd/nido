import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "@/test/msw-server";
import { sendSignIn } from "./sign-in-api";

const answer = (status: number, code: string) =>
  server.use(
    http.post("*/v1/sign-in", () =>
      HttpResponse.json({ error: { code, message: "" } }, { status }),
    ),
  );

describe("sendSignIn", () => {
  it.each([
    [401, "wrong-link", { kind: "wrong-link" }],
    [401, "wrong-code", { kind: "wrong-code" }],
    [429, "too-many-tries", { kind: "too-many-tries", retryAfterSeconds: 60 }],
    // Neither the link nor the code was wrong.
    [403, "other-address", { kind: "refused-address" }],
    [403, "forbidden-host", { kind: "refused-address" }],
    [500, "internal", { kind: "unavailable" }],
  ])("reads a %d %s", async (status, code, problem) => {
    answer(status, code);
    expect(await sendSignIn({ code: "K7QF-2MXW" })).toEqual(problem);
  });
});
