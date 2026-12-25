// What the drivers' integration tests share: they start the fake agent's real program and wait on
// what it sends.
import { tmpdir } from "node:os";
import { fakeAgentCommand, type FakeAgentProtocol, type FakeAgentScript } from "../../testing";
import { startAgentProcess, type AgentProcess } from "../process/agent-process";
import type { AgentEvent, PermissionAnswer, PermissionRequest } from "./driver";

export const cwd = tmpdir();
export const clientInfo = { name: "nido-chats-test", title: "Nido Chats test", version: "0.0.0" };

export type Answer = (request: PermissionRequest, signal: AbortSignal) => Promise<PermissionAnswer>;

export const allowOnce: Answer = async () => ({ optionId: "allow-once" });

/** Starts the fake agent with `script`, the way the engine starts an agent. */
export function startFakeAgent(
  script: FakeAgentScript,
  protocol: FakeAgentProtocol = {},
): Promise<AgentProcess> {
  return startAgentProcess({ ...fakeAgentCommand(script, protocol), cwd, log: () => {} });
}

/** Handlers that keep every event and permission request, and answer with `answer`. */
export function recorder(answer: Answer = allowOnce) {
  const events: AgentEvent[] = [];
  const asked: PermissionRequest[] = [];
  return {
    events,
    asked,
    handlers: {
      onEvent: (event: AgentEvent) => events.push(event),
      onPermission: (request: PermissionRequest, signal: AbortSignal) => {
        asked.push(request);
        return answer(request, signal);
      },
    },
  };
}

/**
 * Waits for `promise`, or fails within 10s, so a stuck test says so instead of hanging. Below the
 * 15s each test gets on the self-hosted Windows and Mac runners.
 */
export async function within<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stuck = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("No answer within 10s.")), 10_000);
  });
  try {
    return await Promise.race([promise, stuck]);
  } finally {
    clearTimeout(timer);
  }
}

/** Resolves when `events` gets one of `type`. */
export async function nextEvent(events: AgentEvent[], type: AgentEvent["type"]) {
  while (!events.some((event) => event.type === type)) await Bun.sleep(5);
}
