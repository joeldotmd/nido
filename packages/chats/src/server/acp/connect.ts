import type { AnyMessage, Stream } from "@agentclientprotocol/sdk/unstable";
import type { AgentDriver, DriverHandlers } from "./driver";
import { StreamHandover } from "./stream-handover";
import { connectV1, type ClientInfo, type V1AgentCapabilities } from "./v1";
import { connectV2 } from "./v2";

// The engine tries version 2 first. If the agent requires version 1, the driver sends a second
// `initialize` on the same connection because version 2's request can't carry version 1's
// capabilities. Only if that fails does the engine restart the agent in version 1.

/** A started agent: its message stream, and how to stop it. */
export type StartedAgent = { messages: Stream; stop(): Promise<unknown> };

/**
 * `agent`, with `ended`: whether its output ended on its own, because the program quit or closed
 * its output before anything stopped it or stopped reading it. `ended` turns true before a reader
 * sees the stream end, so a request that fails because of it can tell.
 */
export function watchedOutput(agent: StartedAgent): { agent: StartedAgent; ended: () => boolean } {
  let ended = false;
  let stopped = false;
  const reader = agent.messages.readable.getReader();
  const readable = new ReadableStream<AnyMessage>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (!done) return controller.enqueue(value);
        if (!stopped) ended = true;
        controller.close();
      } catch (error) {
        if (!stopped) ended = true;
        controller.error(error);
      }
    },
    cancel: (reason) => {
      stopped = true;
      return reader.cancel(reason);
    },
  });
  const stop = () => {
    stopped = true;
    return agent.stop();
  };
  return {
    agent: { messages: { readable, writable: agent.messages.writable }, stop },
    ended: () => ended,
  };
}

/** A driver, with the agent it talks to: the first one started, or the second after a reconnect. */
export type ConnectedAgent<Agent extends StartedAgent> = { agent: Agent; driver: AgentDriver };

/**
 * Starts the agent with `start` and connects to it in version 2, else in version 1. Fails when
 * version 1 fails too; the agents it started are stopped then. `v1Capabilities` comes from the
 * agent's module.
 */
export async function connectAgent<Agent extends StartedAgent>(
  start: () => Promise<Agent>,
  handlers: DriverHandlers,
  clientInfo: ClientInfo,
  v1Capabilities: V1AgentCapabilities = {},
): Promise<ConnectedAgent<Agent>> {
  const first = await start();
  const handover = new StreamHandover(first.messages);
  const onHandover = (driver: AgentDriver): AgentDriver => ({
    ...driver,
    close() {
      driver.close();
      handover.close();
    },
  });

  const v2 = handover.lend();
  try {
    return { agent: first, driver: onHandover(await connectV2(v2.stream, handlers, clientInfo)) };
  } catch {
    // The agent answered with version 1, or refused version 2: try version 1 in place.
    v2.release();
  }
  try {
    const driver = await connectV1(handover.lend().stream, handlers, clientInfo, v1Capabilities);
    return { agent: first, driver: onHandover(driver) };
  } catch {
    // The agent takes only one `initialize`: start it again on version 1.
    handover.close();
    await first.stop();
  }

  const second = await start();
  try {
    return {
      agent: second,
      driver: await connectV1(second.messages, handlers, clientInfo, v1Capabilities),
    };
  } catch (error) {
    await second.stop();
    throw error;
  }
}
