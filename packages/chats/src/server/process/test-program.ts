// A small stand-in for an agent's program, for `agent-process.integration.test.ts`. It speaks
// JSON-RPC lines on stdin and stdout, like an ACP agent, and misbehaves on request. The first
// argument picks how:
// - `echo`: answers each request with its params, its `NIDO_TEST_VALUE` and
//   `NIDO_TEST_USER_VALUE`, and its folder. Exits when stdin closes.
// - `stuck`: ignores SIGTERM and stdin closing, and never exits.
// - `crash`: writes 250 lines to stderr and exits with code 3.
// - `noisy`: writes one oversized line, one that isn't JSON and one that isn't JSON-RPC, each with
//   `NIDO_TEST_VALUE` in it, then a good one.
// - `parent`: starts a `sleep` child, says its PID, and exits when stdin closes, leaving the child
//   running, as Claude Code's adapter leaves its agent.
// - `orphan`: starts a `sleep` child, says its PID, and exits with code 1 at once, as an adapter
//   that crashes mid-turn.
// - `sleep`: runs until it's stopped.
import { spawn } from "node:child_process";
import { z } from "zod";

const mode = process.argv[2];
const secret = process.env.NIDO_TEST_VALUE ?? "";

function send(message: object) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
}

function onLines(handle: (line: string) => void) {
  let pending = "";
  process.stdin.on("data", (chunk: Buffer) => {
    const lines = (pending + chunk.toString("utf8")).split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) if (line.trim() !== "") handle(line);
  });
}

const RequestSchema = z.object({ id: z.int(), params: z.unknown() });

function startChild(then: () => void) {
  const child = spawn(process.execPath, [import.meta.path, "sleep"], { stdio: "ignore" });
  child.once("spawn", () => {
    send({ method: "child", params: { pid: child.pid } });
    then();
  });
}

const keepAlive = () => setInterval(() => {}, 60_000);

switch (mode) {
  case "echo":
    onLines((line) => {
      const request = RequestSchema.parse(JSON.parse(line));
      send({
        id: request.id,
        result: {
          params: request.params,
          value: secret,
          user: process.env.NIDO_TEST_USER_VALUE,
          cwd: process.cwd(),
        },
      });
    });
    process.stdin.on("end", () => process.exit(0));
    send({ method: "ready" });
    break;
  case "stuck":
    process.on("SIGTERM", () => {});
    process.stdin.resume();
    keepAlive();
    send({ method: "ready" });
    break;
  case "crash":
    for (let line = 1; line <= 250; line++) process.stderr.write(`line ${line}\n`);
    process.stderr.write(secret, () => process.exit(3));
    break;
  case "noisy":
    process.stderr.write(`${secret}\n`);
    process.stdout.write(`{"jsonrpc":"2.0","method":"big","params":{"text":"${secret}`);
    process.stdout.write("x".repeat(17 * 1024 * 1024));
    process.stdout.write(`"}}\nnot json ${secret}\n{"secret":"${secret}"}\n`);
    send({ method: "ready" });
    process.stdin.on("end", () => process.exit(0));
    process.stdin.resume();
    break;
  case "parent":
    startChild(() => {});
    process.stdin.on("end", () => process.exit(0));
    process.stdin.resume();
    break;
  case "orphan":
    // Exits once the PID line is written, so the test reads it before seeing the exit.
    startChild(() => process.stdout.write("", () => process.exit(1)));
    break;
  case "sleep":
    keepAlive();
    break;
  default:
    process.exit(64);
}
