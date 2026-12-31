import { ApiError, apiSend } from "@/api/api-client";
import { isRecord } from "@nido/ui";
import { tellOtherTabs } from "./signed-in-elsewhere";

export type SignInProblem =
  | { kind: "wrong-link" }
  | { kind: "wrong-code" }
  | { kind: "too-many-tries"; retryAfterSeconds: number }
  /** The server doesn't take sign-ins from the address the page is open at. */
  | { kind: "refused-address" }
  | { kind: "unavailable" };

const DEFAULT_WAIT_SECONDS = 60;

export async function sendSignIn(
  proof: { link: string } | { code: string },
): Promise<SignInProblem | null> {
  try {
    await apiSend("POST", "/v1/sign-in", proof, isRecord);
    tellOtherTabs();
    return null;
  } catch (error) {
    if (!(error instanceof ApiError) || error.status === null || error.status >= 500) {
      return { kind: "unavailable" };
    }
    if (error.code === "too-many-tries") {
      const retryAfterSeconds = error.details?.retryAfterSeconds ?? DEFAULT_WAIT_SECONDS;
      return { kind: "too-many-tries", retryAfterSeconds };
    }
    if (error.code === "wrong-link" || error.code === "wrong-code") return { kind: error.code };
    if (error.code === "forbidden-host" || error.code === "other-address") {
      return { kind: "refused-address" };
    }
    return { kind: "unavailable" };
  }
}
