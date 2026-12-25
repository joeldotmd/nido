import { describe, expect, test } from "bun:test";
import type { AnyMessage } from "@agentclientprotocol/sdk/unstable";
import { StreamHandover } from "./stream-handover";

// The handover on in-memory streams: what the agent sends, what each lease reads and writes.

const message = (id: number): AnyMessage => ({ jsonrpc: "2.0", id, result: {} });

function agentStream() {
  let send: (message: AnyMessage) => void = () => {};
  let end: () => void = () => {};
  let cancelled = false;
  const readable = new ReadableStream<AnyMessage>({
    start(controller) {
      send = (sent) => controller.enqueue(sent);
      end = () => controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  const written: AnyMessage[] = [];
  const writable = new WritableStream<AnyMessage>({ write: (sent) => void written.push(sent) });
  return {
    stream: { readable, writable },
    send: (id: number) => send(message(id)),
    end: () => end(),
    written,
    cancelled: () => cancelled,
  };
}

async function read(readable: ReadableStream<AnyMessage>, count: number) {
  const reader = readable.getReader();
  const got: AnyMessage[] = [];
  for (let i = 0; i < count; i++) {
    const { done, value } = await reader.read();
    if (done) break;
    got.push(value);
  }
  reader.releaseLock();
  return got;
}

describe("the stream handover", () => {
  test("gives the next lease what the agent sent after a release, in order", async () => {
    const agent = agentStream();
    const handover = new StreamHandover(agent.stream);
    const first = handover.lend();
    agent.send(1);
    expect(await read(first.stream.readable, 1)).toEqual([message(1)]);
    first.release();
    agent.send(2);
    agent.send(3);
    const second = handover.lend();
    agent.send(4);
    expect(await read(second.stream.readable, 3)).toEqual([message(2), message(3), message(4)]);
  });

  test("ends a released lease's readable and refuses its writes", async () => {
    const agent = agentStream();
    const handover = new StreamHandover(agent.stream);
    const lease = handover.lend();
    lease.release();
    expect(await read(lease.stream.readable, 1)).toEqual([]);
    const writer = lease.stream.writable.getWriter();
    const failure = await writer.write(message(1)).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(agent.written).toEqual([]);
  });

  test("writes a lease's messages to the agent", async () => {
    const agent = agentStream();
    const lease = new StreamHandover(agent.stream).lend();
    const writer = lease.stream.writable.getWriter();
    await writer.write(message(1));
    expect(agent.written).toEqual([message(1)]);
  });

  test("releases a lease whose connection cancels it, and keeps reading the agent", async () => {
    const agent = agentStream();
    const handover = new StreamHandover(agent.stream);
    await handover.lend().stream.readable.cancel();
    agent.send(1);
    expect(agent.cancelled()).toBe(false);
    expect(await read(handover.lend().stream.readable, 1)).toEqual([message(1)]);
  });

  test("lends to one connection at a time", () => {
    const handover = new StreamHandover(agentStream().stream);
    handover.lend();
    expect(() => handover.lend()).toThrow("already lent");
  });

  test("ends the lease when the agent's stream ends", async () => {
    const agent = agentStream();
    const lease = new StreamHandover(agent.stream).lend();
    agent.send(1);
    agent.end();
    expect(await read(lease.stream.readable, 2)).toEqual([message(1)]);
  });

  test("stops reading the agent on close", async () => {
    const agent = agentStream();
    const handover = new StreamHandover(agent.stream);
    handover.close();
    await Bun.sleep(0);
    expect(agent.cancelled()).toBe(true);
    expect(() => handover.lend()).toThrow("closed");
  });
});
