import { describe, expect, test } from "bun:test";
import { messageReader, type DropReason, type JsonRpcMessage } from "./messages";

const encoder = new TextEncoder();

/** Feeds `chunks` through a reader, and returns what came out and what was dropped. */
async function read(chunks: (string | Uint8Array)[], maxBytes?: number) {
  const dropped: [DropReason, number][] = [];
  const reader = messageReader((reason, bytes) => dropped.push([reason, bytes]), maxBytes);
  const writer = reader.writable.getWriter();
  const collected = collect(reader.readable);
  for (const chunk of chunks) {
    await writer.write(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
  }
  await writer.close();
  return { messages: await collected, dropped };
}

async function collect(readable: ReadableStream<JsonRpcMessage>) {
  const messages: JsonRpcMessage[] = [];
  const reader = readable.getReader();
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    messages.push(read.value);
  }
  return messages;
}

const ready = '{"jsonrpc":"2.0","method":"ready"}';

describe("messages from an agent", () => {
  test("a message split across chunks, with CRLF and blank lines, arrives once", async () => {
    const { messages, dropped } = await read([
      '{"jsonrpc":"2.0",',
      '"id":1,"result":null}\r\n\n',
      `${ready}`,
    ]);
    expect(messages).toEqual([
      { jsonrpc: "2.0", id: 1, result: null },
      { jsonrpc: "2.0", method: "ready" },
    ]);
    expect(dropped).toEqual([]);
  });

  test("requests, notifications, results and errors pass", async () => {
    const lines = [
      '{"jsonrpc":"2.0","id":"a","method":"session/request_permission","params":{}}',
      '{"jsonrpc":"2.0","method":"session/update","params":[]}',
      '{"jsonrpc":"2.0","id":2,"result":{"stopReason":"end_turn"}}',
      '{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}',
    ];
    const { messages, dropped } = await read([lines.join("\n")]);
    expect(messages).toHaveLength(4);
    expect(dropped).toEqual([]);
  });

  test("a line over the limit is dropped with its size, and the next one arrives", async () => {
    const big = `{"jsonrpc":"2.0","method":"big","params":{"t":"${"x".repeat(200)}"}}\n`;
    const { messages, dropped } = await read([big.slice(0, 100), big.slice(100), ready], 64);
    expect(messages).toEqual([{ jsonrpc: "2.0", method: "ready" }]);
    expect(dropped).toEqual([["too_large", big.length - 1]]);
  });

  test.each([
    ["not_json", "not json at all"],
    ["not_json", '{"jsonrpc":"2.0",'],
    ["not_json_rpc", '{"jsonrpc":"1.0","method":"ready"}'],
    ["not_json_rpc", '{"jsonrpc":"2.0","id":1}'],
    ["not_json_rpc", '{"jsonrpc":"2.0","method":"x","params":"text"}'],
    ["not_json_rpc", '{"jsonrpc":"2.0","id":{"a":1},"result":1}'],
    ["not_json_rpc", "[1,2]"],
  ] as const)("a bad line is dropped as %s: %s", async (reason, line) => {
    const { messages, dropped } = await read([`${line}\n${ready}\n`]);
    expect(messages).toEqual([{ jsonrpc: "2.0", method: "ready" }]);
    expect(dropped).toEqual([[reason, encoder.encode(line).length]]);
  });

  test("a line that isn't UTF-8 is dropped", async () => {
    const { messages, dropped } = await read([new Uint8Array([0xff, 0xfe, 0x0a]), ready]);
    expect(messages).toEqual([{ jsonrpc: "2.0", method: "ready" }]);
    expect(dropped).toEqual([["not_json", 2]]);
  });
});
