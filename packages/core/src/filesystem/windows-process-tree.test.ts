import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { endWindowsProcessTree } from "./windows-process-tree.js";

test("ends a taskkill that never exits, and resolves", async () => {
  const signals: unknown[] = [];
  const taskkill = Object.assign(new EventEmitter(), {
    kill: (signal: unknown) => signals.push(signal),
  });

  await endWindowsProcessTree(42, { spawn: () => taskkill, timeoutMs: 10 });

  expect(signals).toEqual(["SIGKILL"]);
});
