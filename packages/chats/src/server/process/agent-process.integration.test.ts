import { describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startAgentProcess, type AgentProcess, type AgentProcessEvent } from "./agent-process";
import { killAfterMs } from "./stop";
import { z } from "zod";
import type { JsonRpcMessage } from "./messages";

// Each test runs `test-program.ts` as the agent, with real processes and pipes.

const program = path.join(import.meta.dir, "test-program.ts");
const secret = "nido-test-value-5f2c9a";

const EchoAnswerSchema = z.object({
  result: z.object({ params: z.unknown(), value: z.string(), user: z.string(), cwd: z.string() }),
});
const ChildMessageSchema = z.object({
  method: z.literal("child"),
  params: z.object({ pid: z.int() }),
});

async function start(mode: string) {
  const events: AgentProcessEvent[] = [];
  const agent = await startAgentProcess({
    command: process.execPath,
    args: [program, mode],
    cwd: tmpdir(),
    env: { NIDO_TEST_VALUE: secret },
    log: (event) => events.push(event),
  });
  return { agent, events, reader: agent.messages.readable.getReader() };
}

// Only `read`: Bun's and Node's reader types differ in what else they have.
async function next(reader: { read(): Promise<{ value?: JsonRpcMessage }> }) {
  const { value } = await reader.read();
  return value;
}

async function send(agent: AgentProcess, message: JsonRpcMessage) {
  const writer = agent.messages.writable.getWriter();
  await writer.write(message);
  writer.releaseLock();
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitUntilGone(pid: number) {
  const deadline = Date.now() + 2_000;
  while (isRunning(pid) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return !isRunning(pid);
}

describe("an agent's program", () => {
  test("starts in its folder with the user's environment, and answers over stdio", async () => {
    // Stands in for the user's own environment, which the Chats service runs with.
    process.env.NIDO_TEST_USER_VALUE = "from-the-user";
    const { agent, reader } = await start("echo");
    delete process.env.NIDO_TEST_USER_VALUE;
    expect(await next(reader)).toEqual({ jsonrpc: "2.0", method: "ready" });

    await send(agent, { jsonrpc: "2.0", id: 1, method: "initialize", params: { v: 2 } });
    const { result } = EchoAnswerSchema.parse(await next(reader));
    // Both sides resolved: macOS's temporary folder is a symlink, and Windows may use short names.
    expect({ ...result, cwd: realpathSync.native(result.cwd) }).toEqual({
      params: { v: 2 },
      value: secret,
      user: "from-the-user",
      cwd: realpathSync.native(tmpdir()),
    });
    await agent.stop();
  });

  test("stops cleanly, and a second stop changes nothing", async () => {
    const { agent, events } = await start("echo");
    const exit = await agent.stop();
    expect(exit.stopped).toBe(true);
    expect(await agent.stop()).toBe(exit);
    expect(await agent.exited).toBe(exit);
    expect(isRunning(agent.pid)).toBe(false);
    expect(events.filter(({ event }) => event === "chats.agent_process.exited")).toHaveLength(1);
  });

  test("a stuck one that ignores stdin and SIGTERM is killed", async () => {
    const { agent, reader } = await start("stuck");
    await next(reader);
    const started = Date.now();
    const exit = await agent.stop();
    expect(exit.stopped).toBe(true);
    expect(isRunning(agent.pid)).toBe(false);
    if (process.platform !== "win32") {
      expect(exit.signal).toBe("SIGKILL");
      expect(Date.now() - started).toBeGreaterThanOrEqual(killAfterMs - 50);
    }
  });

  test("a crash is noticed, with the last 200 lines of stderr", async () => {
    const { agent, events } = await start("crash");
    const exit = await agent.exited;
    expect(exit).toEqual({ code: 3, signal: null, stopped: false });
    expect(events).toContainEqual({ event: "chats.agent_process.exited", ...exit });

    const tail = agent.stderrTail();
    expect(tail).toHaveLength(200);
    expect(tail[0]).toBe("line 52");
    expect(tail.at(-1)).toBe(secret);
    // Stopping one that already died still settles.
    expect((await agent.stop()).stopped).toBe(false);
  });

  test("an oversized or broken message is dropped and logged, and the next one arrives", async () => {
    const { agent, events, reader } = await start("noisy");
    expect(await next(reader)).toEqual({ jsonrpc: "2.0", method: "ready" });
    const dropped = events.filter(({ event }) => event === "chats.agent_process.message_dropped");
    expect(dropped.map((event) => "reason" in event && event.reason)).toEqual([
      "too_large",
      "not_json",
      "not_json_rpc",
    ]);
    await agent.stop();
  });

  test("a program that can't start is refused, without its arguments or environment", async () => {
    const attempt = startAgentProcess({
      command: path.join(tmpdir(), "no-such-agent-program"),
      args: [`--token=${secret}`],
      cwd: tmpdir(),
      env: { NIDO_TEST_VALUE: secret },
      log: () => {},
    });
    const error = await attempt.then(
      () => undefined,
      (caught: unknown) => caught,
    );
    if (!(error instanceof Error)) throw new Error("The start should have failed.");
    expect(error.message).toStartWith("Unable to start ");
    expect(error.message).not.toContain(secret);
  });

  test("no environment variable is ever logged", async () => {
    const runs = await Promise.all(["noisy", "crash", "stuck", "echo"].map(start));
    await Promise.all(runs.map(({ agent }) => agent.stop()));
    const logged = JSON.stringify(runs.flatMap(({ events }) => events));
    expect(logged).toContain("chats.agent_process.exited");
    expect(logged).not.toContain(secret);
    expect(logged).not.toContain("NIDO_TEST_VALUE");
  });

  // On Windows this is the process-tree case: `taskkill /T` ends the tree from the agent's PID.
  test("a child the program started is stopped with it", async () => {
    const { agent, reader } = await start("parent");
    const childPid = ChildMessageSchema.parse(await next(reader)).params.pid;
    expect(isRunning(childPid)).toBe(true);

    await agent.stop();
    expect(await waitUntilGone(childPid)).toBe(true);
  });

  // Windows can't find the tree once its root is gone; `stop.ts` names that gap.
  test.skipIf(process.platform === "win32")(
    "a child left by an agent that crashed is stopped too",
    async () => {
      const { agent, reader } = await start("orphan");
      const childPid = ChildMessageSchema.parse(await next(reader)).params.pid;
      expect((await agent.exited).code).toBe(1);
      expect(isRunning(childPid)).toBe(true);

      await agent.stop();
      expect(await waitUntilGone(childPid)).toBe(true);
    },
  );
});
