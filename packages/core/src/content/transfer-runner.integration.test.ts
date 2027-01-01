import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { processStartTime } from "../filesystem/process-start-time.js";
import {
  executeContentTransfer,
  listUnfinishedTransfers,
  planContentTransfer,
  recoverContentTransfer,
} from "./transfer.js";

let nest = "";

afterEach(async () => {
  if (nest) await rm(nest, { recursive: true, force: true });
});

async function nestWithFolder(): Promise<string> {
  nest = await mkdtemp(join(tmpdir(), "nido-transfer-runner-"));
  await mkdir(join(nest, ".nido"));
  await mkdir(join(nest, "tree"));
  await writeFile(join(nest, "tree", "a.txt"), "a", "utf8");
  return nest;
}

function recordPath(id: string): string {
  return join(nest, ".nido", "transactions", "transfers", `${id}.json`);
}

function lockPath(id: string): string {
  return join(nest, ".nido", "transactions", "transfers", `${id}.recovering`);
}

async function waitFor(path: string): Promise<void> {
  for (let tries = 0; !existsSync(path); tries++) {
    if (tries > 600) throw new Error(`Timed out waiting for ${path}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** Moves `tree` and stops a move halfway, as a process that's gone would leave it. */
async function stoppedMove(): Promise<string> {
  const plan = await planContentTransfer("move", nest, "tree", nest, "moved");
  let failed = false;
  const fs = {
    ...nodeFileSystem,
    async removeFile(path: string) {
      if (!failed && path.endsWith("a.txt")) {
        failed = true;
        throw new Error("simulated stop");
      }
      await nodeFileSystem.removeFile!(path);
    },
  };
  const result = await executeContentTransfer(
    plan,
    { confirmed: true, planId: plan.id, authority: "local-scripted" },
    { fs },
  );
  expect(result).toMatchObject({ status: "interrupted", recovery: "required" });
  return plan.id;
}

async function nameRunner(id: string, runner: { pid: number; startedAt: string | null }) {
  const record: unknown = JSON.parse(await readFile(recordPath(id), "utf8"));
  await writeFile(recordPath(id), JSON.stringify({ ...Object(record), runner }), "utf8");
}

describe("a transfer's runner", () => {
  test("a move still running in another process isn't recovered from this one", async () => {
    await nestWithFolder();
    const paused = join(nest, "paused");
    const resume = join(nest, "resume");
    // The other process moves `tree` and waits before removing the original.
    const script = `
      import { existsSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      import { nodeFileSystem } from ${JSON.stringify(join(import.meta.dir, "../filesystem/filesystem.js"))};
      import { executeContentTransfer, planContentTransfer } from ${JSON.stringify(join(import.meta.dir, "transfer.js"))};
      const { NEST: nest, PAUSED: paused, RESUME: resume } = process.env;
      const fs = {
        ...nodeFileSystem,
        async removeFile(path) {
          if (path === join(nest, "tree", "a.txt") && !existsSync(paused)) {
            writeFileSync(paused, "");
            while (!existsSync(resume)) await new Promise((r) => setTimeout(r, 25));
          }
          await nodeFileSystem.removeFile(path);
        },
      };
      const plan = await planContentTransfer("move", nest, "tree", nest, "moved");
      const result = await executeContentTransfer(
        plan,
        { confirmed: true, planId: plan.id, authority: "local-scripted" },
        { fs },
      );
      console.log(result.status);
    `;
    const child = Bun.spawn([process.execPath, "-e", script], {
      env: { ...process.env, NEST: nest, PAUSED: paused, RESUME: resume },
      stdout: "pipe",
      stderr: "inherit",
    });
    try {
      await waitFor(paused);
      const { transfers } = await listUnfinishedTransfers(nest);
      expect(transfers).toEqual([expect.objectContaining({ running: true, recovery: "finish" })]);
      const id = transfers[0]!.id;
      await expect(recoverContentTransfer(nest, id)).rejects.toThrow(
        `Unable to recover "${id}": it's still running.`,
      );
      // Refusing changed nothing: the other process finishes its move.
      await writeFile(resume, "");
      expect((await new Response(child.stdout).text()).trim()).toBe("complete");
      expect(await child.exited).toBe(0);
      expect(await readFile(join(nest, "moved", "a.txt"), "utf8")).toBe("a");
      expect(existsSync(join(nest, "tree"))).toBe(false);
      expect(await listUnfinishedTransfers(nest)).toEqual({ transfers: [], unreadable: [] });
    } finally {
      child.kill();
    }
  });

  test("a move running in this process is running, and stopped once it stops", async () => {
    await nestWithFolder();
    const plan = await planContentTransfer("move", nest, "tree", nest, "moved");
    let seen: unknown;
    const fs = {
      ...nodeFileSystem,
      async removeFile(path: string) {
        if (seen === undefined && path === join(nest, "tree", "a.txt")) {
          const { transfers } = await listUnfinishedTransfers(nest);
          seen = transfers.map(({ running }) => running);
          await expect(recoverContentTransfer(nest, plan.id)).rejects.toThrow("it's still running");
          throw new Error("simulated stop");
        }
        await nodeFileSystem.removeFile!(path);
      },
    };
    const result = await executeContentTransfer(
      plan,
      { confirmed: true, planId: plan.id, authority: "local-scripted" },
      { fs },
    );
    expect(result).toMatchObject({ status: "interrupted", recovery: "required" });
    expect(seen).toEqual([true]);
    // The record no longer names this process, which keeps running.
    expect(JSON.parse(await readFile(recordPath(plan.id), "utf8")).runner).toBeNull();
    expect((await listUnfinishedTransfers(nest)).transfers).toEqual([
      expect.objectContaining({ id: plan.id, running: false }),
    ]);
    expect(await recoverContentTransfer(nest, plan.id)).toMatchObject({ status: "complete" });
  });

  // Finish the move after reading its record but before checking whether it’s running.
  // The first read still returns the old record.
  test("a transfer that finishes while the list reads it isn't listed", async () => {
    await nestWithFolder();
    const id = await stoppedMove();
    let finished = false;
    const fs = {
      ...nodeFileSystem,
      async readText(path: string) {
        const text = await nodeFileSystem.readText(path);
        if (!finished && path === recordPath(id)) {
          finished = true;
          expect(await recoverContentTransfer(nest, id)).toMatchObject({ status: "complete" });
        }
        return text;
      },
    };
    expect(await listUnfinishedTransfers(nest, { fs })).toEqual({ transfers: [], unreadable: [] });
    expect(finished).toBe(true);
  });

  test("a move whose process is gone can be recovered", async () => {
    await nestWithFolder();
    const id = await stoppedMove();
    const child = Bun.spawn([process.execPath, "-e", ""]);
    await child.exited;
    await nameRunner(id, { pid: child.pid, startedAt: "1" });
    expect((await listUnfinishedTransfers(nest)).transfers).toEqual([
      expect.objectContaining({ id, running: false }),
    ]);
    expect(await recoverContentTransfer(nest, id)).toMatchObject({ status: "complete" });
  });

  test("a move whose process ID now belongs to a later process can be recovered", async () => {
    await nestWithFolder();
    const id = await stoppedMove();
    // This process is alive, but it started at another time than the one the record names.
    await nameRunner(id, { pid: process.pid, startedAt: "started earlier" });
    expect((await listUnfinishedTransfers(nest)).transfers).toEqual([
      expect.objectContaining({ id, running: false }),
    ]);
    expect(await recoverContentTransfer(nest, id)).toMatchObject({ status: "complete" });
  });

  test("a move named for a live process can't be recovered", async () => {
    await nestWithFolder();
    const id = await stoppedMove();
    const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"]);
    try {
      // `/proc` and `ps` know the process as soon as it's spawned.
      await nameRunner(id, { pid: child.pid, startedAt: await processStartTime(child.pid) });
      expect((await listUnfinishedTransfers(nest)).transfers).toEqual([
        expect.objectContaining({ id, running: true }),
      ]);
      await expect(recoverContentTransfer(nest, id)).rejects.toThrow(
        `Unable to recover "${id}": it's still running.`,
      );
      expect(existsSync(recordPath(id))).toBe(true);
    } finally {
      child.kill();
      await child.exited;
    }
    expect(await recoverContentTransfer(nest, id)).toMatchObject({ status: "complete" });
  });

  test("a move another process is recovering isn't recovered again", async () => {
    await nestWithFolder();
    const id = await stoppedMove();
    const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"]);
    try {
      const holder = { pid: child.pid, startedAt: await processStartTime(child.pid) };
      await writeFile(lockPath(id), JSON.stringify(holder), "utf8");
      await expect(recoverContentTransfer(nest, id)).rejects.toThrow(
        `Unable to recover "${id}": it's still running.`,
      );
      // The other recovery's lock stays, and so does the record.
      expect(JSON.parse(await readFile(lockPath(id), "utf8"))).toEqual(holder);
      expect(existsSync(recordPath(id))).toBe(true);
    } finally {
      child.kill();
      await child.exited;
    }
  });

  test("leaves a fresh empty lock alone and takes it over after 1m", async () => {
    await nestWithFolder();
    const id = await stoppedMove();
    await writeFile(lockPath(id), "");
    await expect(recoverContentTransfer(nest, id)).rejects.toThrow("it's still running");
    expect(existsSync(lockPath(id))).toBe(true);

    const old = new Date(Date.now() - 61_000);
    await utimes(lockPath(id), old, old);
    expect(await recoverContentTransfer(nest, id)).toMatchObject({ status: "complete" });
    expect(existsSync(lockPath(id))).toBe(false);
  });

  test("two recoveries started at once: one recovers, the other is refused", async () => {
    await nestWithFolder();
    const id = await stoppedMove();
    const results = await Promise.allSettled([
      recoverContentTransfer(nest, id),
      recoverContentTransfer(nest, id),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toEqual([
      { status: "fulfilled", value: expect.objectContaining({ status: "complete" }) },
    ]);
    expect(results.filter((r) => r.status === "rejected")).toEqual([
      { status: "rejected", reason: expect.any(Error) },
    ]);
    expect(existsSync(lockPath(id))).toBe(false);
  });

  test("a recovery that waited for another's lock doesn't redo what the other did", async () => {
    await nestWithFolder();
    const id = await stoppedMove();
    let first = true;
    const fs = {
      ...nodeFileSystem,
      // Another recovery takes the lock first and finishes before this one gets it.
      async writeTextExclusive(path: string, text: string) {
        if (first && path === lockPath(id)) {
          first = false;
          expect(await recoverContentTransfer(nest, id)).toMatchObject({ status: "complete" });
        }
        await nodeFileSystem.writeTextExclusive!(path, text);
      },
    };
    await expect(recoverContentTransfer(nest, id, { fs })).rejects.toThrow(
      `Unable to recover "${id}": this Nest has no unfinished transfer with that ID.`,
    );
    expect(await readFile(join(nest, "moved", "a.txt"), "utf8")).toBe("a");
    expect(existsSync(lockPath(id))).toBe(false);
  });

  test("a lock left by a recovery whose process is gone is taken over", async () => {
    await nestWithFolder();
    const id = await stoppedMove();
    const child = Bun.spawn([process.execPath, "-e", ""]);
    await child.exited;
    await writeFile(lockPath(id), JSON.stringify({ pid: child.pid, startedAt: "1" }), "utf8");
    expect(await recoverContentTransfer(nest, id)).toMatchObject({ status: "complete" });
    expect(existsSync(lockPath(id))).toBe(false);
  });

  test("a move listed while it runs is never listed as unreadable", async () => {
    await nestWithFolder();
    for (let index = 0; index < 40; index++) {
      await writeFile(join(nest, "tree", `${index}.txt`), `${index}`, "utf8");
    }
    const plan = await planContentTransfer("move", nest, "tree", nest, "moved");
    let done = false;
    const unreadable: unknown[] = [];
    let lists = 0;
    // Lists again and again while the move saves its record and clears its log.
    const listing = (async () => {
      while (!done) {
        unreadable.push(...(await listUnfinishedTransfers(nest)).unreadable);
        lists++;
      }
    })();
    const result = await executeContentTransfer(plan, {
      confirmed: true,
      planId: plan.id,
      authority: "local-scripted",
    }).finally(() => {
      done = true;
    });
    await listing;
    expect(result.status).toBe("complete");
    expect(lists).toBeGreaterThan(1);
    expect(unreadable).toEqual([]);
  });

  test("a record from before Nido named its runner counts as stopped", async () => {
    await nestWithFolder();
    const id = await stoppedMove();
    const record: Record<string, unknown> = JSON.parse(await readFile(recordPath(id), "utf8"));
    delete record.runner;
    await writeFile(recordPath(id), JSON.stringify(record), "utf8");
    expect((await listUnfinishedTransfers(nest)).transfers).toEqual([
      expect.objectContaining({ id, running: false }),
    ]);
  });
});
