import { afterEach, describe, expect, test } from "bun:test";
import type { FakeAgentProtocol } from "../../testing";
import type { AgentProcess } from "../process/agent-process";
import { connectAgent } from "./connect";
import type { AgentDriver } from "./driver";
import { clientInfo, cwd, recorder, startFakeAgent, within } from "./test-agents";

// Connects to the fake agent's real program the way the engine will: version 2 first, then version
// 1 on the same connection, then version 1 on a new one.

const running: AgentProcess[] = [];
const drivers: AgentDriver[] = [];

afterEach(async () => {
  for (const driver of drivers.splice(0)) driver.close();
  await Promise.all(running.splice(0).map((agent) => agent.stop()));
});

async function connect(protocol: FakeAgentProtocol = {}) {
  const started: AgentProcess[] = [];
  const { events, asked, handlers } = recorder();
  const connected = await within(
    connectAgent(
      async () => {
        const agent = await startFakeAgent("permission", protocol);
        started.push(agent);
        running.push(agent);
        return agent;
      },
      handlers,
      clientInfo,
    ),
  );
  drivers.push(connected.driver);
  const { driver } = connected;
  const { sessionId } = await within(driver.newSession(cwd));
  const turn = await within(driver.prompt(sessionId, [{ type: "text", text: "Change it" }]));
  return { ...connected, started, events, asked, turn };
}

describe("connecting to an agent", () => {
  test("speaks version 2 when the agent does", async () => {
    const { driver, started, turn, asked } = await connect();
    expect(started).toHaveLength(1);
    expect(driver.protocolVersion).toBe(2);
    expect(driver.initializeAnswer).toMatchObject({ protocolVersion: 2 });
    expect(turn).toMatchObject({ outcome: "ended", stopReason: "end_turn" });
    expect(asked).toHaveLength(1);
  });

  test("sends a second initialize in version 1 on the same connection when the agent answers 1", async () => {
    const { driver, started, agent, turn, asked, events } = await connect({ v1Only: true });
    expect(started).toHaveLength(1);
    expect(started[0]).toBe(agent);
    expect(driver.protocolVersion).toBe(1);
    expect(driver.agent?.name).toBe("nido-fake-agent");
    expect(driver.initializeAnswer).toMatchObject({ protocolVersion: 1 });
    expect(turn).toMatchObject({ outcome: "ended", stopReason: "end_turn", messageId: null });
    expect(asked).toHaveLength(1);
    expect(events.filter((event) => event.type === "step-change")).toHaveLength(2);
  });

  test("starts the agent again on version 1 when it refuses the second initialize", async () => {
    const { driver, started, agent, turn } = await connect({
      v1Only: true,
      refuseSecondInitialize: true,
    });
    expect(started).toHaveLength(2);
    expect(started[1]).toBe(agent);
    // The first agent was stopped before the second one started.
    const [first] = started;
    if (!first) throw new Error("The first agent didn't start.");
    expect(await within(first.exited)).toMatchObject({ stopped: true });
    expect(driver.protocolVersion).toBe(1);
    expect(turn).toMatchObject({ outcome: "ended", stopReason: "end_turn" });
  });
});
