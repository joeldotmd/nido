import { beforeEach, describe, expect, test } from "bun:test";
import { Writable } from "node:stream";
import { resultsOutput } from "./results-output.js";
import { configureCliColor } from "./style.js";

// Another test file in this process can leave colors on.
beforeEach(() => {
  configureCliColor("never");
});

function failingOutput(code: string) {
  const errors: string[] = [];
  const exitCodes: number[] = [];
  let writes = 0;
  const output = new Writable({
    autoDestroy: false,
    write(_chunk, _encoding, done) {
      writes += 1;
      done(Object.assign(new Error(`${code}: raw system text`), { code }));
    },
  });
  const results = resultsOutput("none", {
    output,
    printError: (line) => errors.push(line),
    setExitCode: (exitCode) => exitCodes.push(exitCode),
  });
  return { results, errors, exitCodes, writes: () => writes };
}

describe("resultsOutput", () => {
  test.each([
    ["ENOSPC", "Unable to write the results: the disk is full."],
    ["EACCES", "Unable to write the results: permission denied."],
    ["EIO", "Unable to write the results."],
  ])("reports %s once and sets exit code 1", async (code, message) => {
    const { results, errors, exitCodes, writes } = failingOutput(code);
    results.print("one");
    results.print("two");
    await Bun.sleep(5);
    results.print("three");
    expect(errors).toEqual([message]);
    expect(exitCodes).toEqual([1]);
    expect(results.closed.aborted).toBe(true);
    expect(writes()).toBeLessThan(3);
  });

  test("leaves stderr and the exit code unchanged on EPIPE", async () => {
    const { results, errors, exitCodes } = failingOutput("EPIPE");
    results.print("one");
    await Bun.sleep(5);
    expect({ errors, exitCodes }).toEqual({ errors: [], exitCodes: [] });
    expect(results.closed.aborted).toBe(true);
  });
});
