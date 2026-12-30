import type { ChangeSender } from "@nido/core";
import type { FastifyRequest } from "fastify";

/** Pass only the fields safe to save in a Nest's audit records. These records sync with the Nest. */
export function askedBy({ sender }: FastifyRequest): {
  authority: "local-api";
  sender: ChangeSender;
} {
  if (!sender) throw new Error("A change reached its route without a sender.");
  return {
    authority: "local-api",
    sender:
      sender.kind === "browser"
        ? { kind: "browser", session: sender.session, browser: sender.browser }
        : { kind: "nido-program" },
  };
}
