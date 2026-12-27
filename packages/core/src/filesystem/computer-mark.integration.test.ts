import { expect, test } from "bun:test";
import { computerMark, readStartId } from "./computer-mark.js";

test("every process on this computer gets the same mark, from the system's own start", async () => {
  // Without a start ID the mark falls back to the host name, which can change.
  expect(await readStartId(process.platform)).toBeTruthy();
  const script = `
    const { computerMark } = await import(${JSON.stringify(new URL("./computer-mark.ts", import.meta.url).href)});
    console.log(await computerMark());
  `;
  const child = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe" });
  const printed = await new Response(child.stdout).text();
  await child.exited;
  expect(printed.trim()).toBe(await computerMark());
});
