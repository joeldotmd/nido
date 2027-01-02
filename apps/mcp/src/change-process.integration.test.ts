import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import {
  accessStateFolder,
  findTransfer,
  ignoreFolderFlags,
  openConnectedApps,
  takeNestTurn,
} from "@nido/core";
import {
  buildSampleHome,
  hostileFolder,
  temporaryLocatorEnv,
  useTemporaryHome,
  type HostileFolder,
} from "@nido/core/testing";
import { z } from "zod";

const CLI = join(import.meta.dir, "..", "..", "cli", "src", "index.ts");
const APP = { name: "garden-app", version: "1" };
const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": APP,
  "io.modelcontextprotocol/clientCapabilities": {},
};
// Keep the move running long enough to kill the server mid-transfer.
const FILES = 800;
// Allow extra time to start several processes on a busy machine.
const LIMIT_MS = 60_000;

const AnswerSchema = z.object({
  status: z.string().optional(),
  id: z.string().optional(),
  changeId: z.string().optional(),
  message: z.string().optional(),
  replaced: z.object({ path: z.string() }).optional(),
  transfers: z.array(z.looseObject({ message: z.string().optional() })).optional(),
});
const ReplySchema = z.object({
  id: z.number(),
  result: z.object({
    isError: z.boolean().optional(),
    content: z.array(z.object({ text: z.string().optional() })).optional(),
    structuredContent: AnswerSchema.optional(),
  }),
});

let dir = "";
let nest = "";
let otherNest = "";
let folder: HostileFolder;
let env: Record<string, string | undefined> = {};
let children: ChildProcess[] = [];

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "nido-mcp-process-")));
  const home = await buildSampleHome(dir, { variant: "full" });
  nest = home.nests[0]!.path;
  otherNest = home.nests[1]!.path;
  const testEnv = await useTemporaryHome(temporaryLocatorEnv(dir), home.homePath);
  env = { ...process.env, ...testEnv };
  folder = await hostileFolder(join(dir, "project"), {});
  const connected = connect();
  await connected.call("list_roots", {});
  await connected.close();
  const apps = openConnectedApps(accessStateFolder(home.homePath, { env: testEnv })!);
  await apps.setChanges((await apps.list())[0]!.id, true, "settings");
}, LIMIT_MS);

afterEach(() => {
  for (const child of children) child.kill("SIGKILL");
  children = [];
});

afterAll(() => rm(dir, { recursive: true, force: true }));

/** Start `nido mcp` in a project whose `bunfig.toml` tries to run code. */
function connect() {
  // `nido` starts with these flags too.
  const child = spawn(process.execPath, [...ignoreFolderFlags(), CLI, "mcp"], {
    cwd: folder.path,
    env,
    stdio: ["pipe", "pipe", "inherit"],
  });
  children.push(child);
  const replies = new Map<number, (reply: z.output<typeof ReplySchema>["result"]) => void>();
  createInterface({ input: child.stdout }).on("line", (line) => {
    const { id, result } = ReplySchema.parse(JSON.parse(line));
    replies.get(id)?.(result);
  });
  let lastId = 0;
  const call = async (name: string, args: object) => {
    const id = ++lastId;
    const { promise, resolve } = Promise.withResolvers<z.output<typeof ReplySchema>["result"]>();
    replies.set(id, resolve);
    const params = { name, arguments: args, _meta: META };
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params })}\n`);
    const { isError, content, structuredContent } = await promise;
    return isError ? { error: content?.[0]?.text } : { ...structuredContent };
  };
  const kill = async () => {
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  };
  const close = async () => {
    const exited = once(child, "exit");
    child.stdin.end();
    await exited;
  };
  return { call, kill, close };
}

async function until<Value>(look: () => Promise<Value | null | undefined | false>) {
  const limit = Date.now() + 20_000;
  while (Date.now() < limit) {
    const value = await look();
    if (value) return value;
    await Bun.sleep(5);
  }
  throw new Error("Timed out after 20s waiting for the expected condition.");
}

async function largeFolder(name: string) {
  const path = join(nest, name);
  await mkdir(path);
  for (let index = 0; index < FILES; index += 1)
    await writeFile(join(path, `${index}.txt`), `${index}\n`);
  return path;
}

const RunnerSchema = z.object({ runner: z.object({ pid: z.number() }) });
const runnerOf = async (nestRoot: string, id: string) =>
  RunnerSchema.parse(
    JSON.parse(await readFile(join(nestRoot, `.nido/transactions/transfers/${id}.json`), "utf8")),
  ).runner.pid;

test(
  "a move survives server shutdown and a new connection retrieves the result",
  async () => {
    const from = await largeFolder("seeds");
    const to = join(otherNest, "seeds");
    const app = connect();
    const { id = "" } = { id: undefined, ...(await app.call("preview_move", { from, to })) };
    void app.call("run_move", { id });
    await until(async () => (await findTransfer(otherNest, id))?.state === "unfinished");
    await app.kill();
    expect(await findTransfer(otherNest, id)).toMatchObject({ state: "unfinished", running: true });

    const next = connect();
    expect(await next.call("run_move", { id })).toMatchObject({ status: "complete", changeId: id });
    expect(await readdir(to)).toHaveLength(FILES);
    expect(await readdir(nest)).not.toContain("seeds");
    const record: unknown = JSON.parse(
      await readFile(join(otherNest, `.nido/audit/transfers/${id}.json`), "utf8"),
    );
    expect(record).toMatchObject({ sender: { kind: "connection", name: APP.name } });
    expect(folder.scriptRan()).toBe(false);
  },
  LIMIT_MS,
);

test(
  "killing the server cancels a move still waiting for its turn",
  async () => {
    const from = join(nest, "waiting.txt");
    await writeFile(from, "beans\n");
    const held = await takeNestTurn(nest, { kind: "alone" }, { what: "change" });
    const tickets = () => readdir(join(nest, ".nido/catalog/changes"));
    const before = (await tickets()).length;
    try {
      const app = connect();
      const preview = await app.call("preview_move", { from, to: join(nest, "moved.txt") });
      void app.call("run_move", { id: "id" in preview ? preview.id : "" });
      await until(async () => (await tickets()).length > before);
      await app.kill();
      await until(async () => (await tickets()).length === before);
    } finally {
      await held.release();
    }
    expect(await readFile(from, "utf8")).toBe("beans\n");
    expect(await readdir(nest)).not.toContain("moved.txt");
  },
  LIMIT_MS,
);

test(
  "reports a stopped move when the child process is killed",
  async () => {
    const from = await largeFolder("bulbs");
    const to = join(otherNest, "bulbs");
    const app = connect();
    const { id = "" } = { id: undefined, ...(await app.call("preview_move", { from, to })) };
    const answer = app.call("run_move", { id });
    process.kill(await until(() => runnerOf(otherNest, id).catch(() => null)), "SIGKILL");
    const stopped = {
      status: "stopped",
      id,
      message: `Unable to move \`${from}\`: the move stopped before it was complete. Call \`finish_transfer\` with this ID to complete it.`,
    };
    expect(await answer).toMatchObject(stopped);
    expect(await connect().call("run_move", { id })).toMatchObject(stopped);
    expect(await readdir(from)).toHaveLength(FILES);

    const next = connect();
    const { transfers = [] } = {
      transfers: undefined,
      ...(await next.call("list_unfinished_transfers", {})),
    };
    expect(transfers).toMatchObject([{ id, operation: "move", from, to, running: false }]);
    // Recovery depends on whether copying finished before the process was killed.
    const status = transfers[0]?.message?.includes("complete") ? "complete" : "rolled-back";
    expect(await next.call("finish_transfer", { id })).toMatchObject({ status });
    expect(await readdir(status === "complete" ? to : from)).toHaveLength(FILES);
    expect(await next.call("list_unfinished_transfers", {})).toEqual({ transfers: [] });
  },
  LIMIT_MS,
);
