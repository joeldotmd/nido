// The events of agents' installs, for the whole Home: `GET /v1/chats/agents/events`. A person's
// screen and an agent that started an install read the same steps.

import { z } from "zod";
import { InstallAskerSchema } from "./api";
import { AgentIdSchema, CountSchema, LabelSchema, TimeSchema } from "./basics";

/** Where a running install is. `bytes` counts what has been downloaded so far. */
export const InstallStepSchema = z.discriminatedUnion("kind", [
  /** Reading the ACP Registry for the version to install. */
  z.strictObject({ kind: z.literal("finding-version") }),
  z.strictObject({ kind: z.literal("downloading"), version: LabelSchema, bytes: CountSchema }),
  /** Downloaded; the new adapter is checked by starting it and opening a session. */
  z.strictObject({ kind: z.literal("starting"), version: LabelSchema, bytes: CountSchema }),
]);
export type InstallStep = z.infer<typeof InstallStepSchema>;

/**
 * Why an install failed. `unreachable` and `timeout` are the ACP Registry's or npm's; `registry-refused`
 * is a registry answer Chats can't use; `start-check` is a new adapter that didn't start.
 */
export const InstallFailureReasonSchema = z.enum([
  "unreachable",
  "timeout",
  "registry-refused",
  "not-listed",
  "entry-refused",
  "version-missing",
  "integrity",
  "disk-full",
  "adapter-invalid",
  "start-check",
  "failed",
]);
export type InstallFailureReason = z.infer<typeof InstallFailureReasonSchema>;

export const InstallEndSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("installed"), version: LabelSchema }),
  z.strictObject({ kind: z.literal("failed"), reason: InstallFailureReasonSchema }),
  z.strictObject({ kind: z.literal("canceled") }),
]);
export type InstallEnd = z.infer<typeof InstallEndSchema>;

const installBase = {
  agentId: AgentIdSchema,
  /** When the install started, and how long it has run, by the service's clock. */
  startedAt: TimeSchema,
  elapsedMs: CountSchema,
  /** Who asked for it; a request that joined a running install doesn't change it. */
  askedBy: InstallAskerSchema,
};

/**
 * An install's step or its end. A stream that opens while an install runs gets that install's
 * latest step first.
 */
export const AgentInstallEventSchema = z.discriminatedUnion("type", [
  z.strictObject({ ...installBase, type: z.literal("install-step"), step: InstallStepSchema }),
  z.strictObject({ ...installBase, type: z.literal("install-ended"), end: InstallEndSchema }),
]);
export type AgentInstallEvent = z.infer<typeof AgentInstallEventSchema>;
