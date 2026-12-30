import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isProcessAlive } from "../filesystem/process-liveness.js";
import { ExpressionRunner, startExpressionProcess } from "./expression-runner.js";

const input = { source: ".*.*.*.*=x", caseSensitive: false, options: {} };
const ENDLESS_LINE = "a".repeat(4000);

async function waitUntilGone(pid: number): Promise<boolean> {
  const deadline = Date.now() + 10_000;
  while (isProcessAlive(pid) && Date.now() < deadline) await Bun.sleep(25);
  return !isProcessAlive(pid);
}

test("returns results in the order the files were sent", async () => {
  const runner = new ExpressionRunner({ ...input, source: "b+" });
  const found = await Promise.all(["b", "a", "a\u2028bb"].map((text) => runner.match(text)));
  runner.end();
  expect(found.map(({ lines }) => lines[0]?.matches ?? null)).toEqual([
    [{ start: 0, end: 1 }],
    null,
    [{ start: 2, end: 4 }],
  ]);
});

test("exits mid-match when the parent process is killed", async () => {
  const script = `
    const { startExpressionProcess } = await import(${JSON.stringify(join(import.meta.dir, "expression-runner.ts"))});
    const child = startExpressionProcess();
    child.send(${JSON.stringify(input)});
    child.send("");
    child.once("message", () => {
      child.send(${JSON.stringify(ENDLESS_LINE)}, () => console.log(child.pid));
    });
  `;
  const parent = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe" });
  const { value } = await parent.stdout.getReader().read();
  const pid = Number(new TextDecoder().decode(value));
  expect(isProcessAlive(pid)).toBe(true);
  // Let the child start the match before killing its parent.
  await Bun.sleep(300);
  parent.kill("SIGKILL");
  expect(await waitUntilGone(pid)).toBe(true);
}, 30_000);

test.skipIf(process.platform !== "linux")(
  "inherits no environment variables and keeps search input off the command line",
  async () => {
    const child = startExpressionProcess();
    try {
      child.send(input);
      child.send("");
      await new Promise((resolve) => child.once("message", resolve));
      const names = (await readFile(`/proc/${child.pid}/environ`, "utf8"))
        .split("\0")
        .filter(Boolean)
        .map((entry) => entry.split("=")[0]);
      expect(names.filter((name) => !name?.startsWith("NODE_CHANNEL_"))).toEqual([]);
      const command = (await readFile(`/proc/${child.pid}/cmdline`, "utf8")).split("\0");
      expect(command.filter(Boolean)).toEqual([
        process.execPath,
        "--no-env-file",
        join(import.meta.dir, "expression-process.ts"),
      ]);
    } finally {
      child.kill("SIGKILL");
    }
  },
);
