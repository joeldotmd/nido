import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { accessStateFolder, isProcessAlive, openConnectedApps } from "@nido/core";
import {
  buildSampleHome,
  temporaryLocatorEnv,
  useTemporaryHome,
  writeGitRepository,
} from "@nido/core/testing";
import { z } from "zod";

const CLI = join(import.meta.dir, "..", "..", "cli", "src", "index.ts");
const NEWEST = {
  _meta: {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "newest", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  },
};
const AnswerSchema = z.object({
  id: z.number(),
  result: z.object({
    instructions: z.string().optional(),
    tools: z.array(z.object({ name: z.string(), annotations: z.unknown() })).optional(),
    skills: z.array(z.object({ uri: z.string() })).optional(),
    isError: z.boolean().optional(),
    content: z.unknown().optional(),
    structuredContent: z.unknown().optional(),
  }),
});

let dir = "";
let nest = "";
let shop = "";
let env: Record<string, string | undefined> = {};
let stateFolder = "";
const started: ChildProcess[] = [];

beforeAll(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "nido-mcp-")));
  const home = await buildSampleHome(dir, { variant: "demo" });
  nest = home.nests[0]!.path;
  shop = join(home.homePath, "repos/shop");
  await writeGitRepository(shop);
  env = { ...process.env, ...(await useTemporaryHome(temporaryLocatorEnv(dir), home.homePath)) };
  stateFolder = accessStateFolder(home.homePath, { env })!;
});

afterAll(async () => {
  for (const child of started) child.kill("SIGKILL");
  await rm(dir, { recursive: true, force: true });
});

/** Sends all requests to `nido mcp` before reading replies. Closes stdin after the last reply. */
async function ask(newest: boolean, requests: [method: string, params: object][]) {
  const child = spawn(process.execPath, [CLI, "mcp"], {
    cwd: shop,
    env,
    stdio: ["pipe", "pipe", "inherit"],
  });
  started.push(child);
  const exited = once(child, "exit");
  const send = (message: object) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const first: [string, object] = newest
    ? ["server/discover", {}]
    : [
        "initialize",
        {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "older", version: "1" },
        },
      ];
  const all = [first, ...requests];
  all.forEach(([method, params], id) => {
    send({ id, method, params: newest ? { ...params, ...NEWEST } : params });
    if (id === 0 && !newest) send({ method: "notifications/initialized" });
  });
  const answers = new Map<number, z.output<typeof AnswerSchema>["result"]>();
  // Every line on stdout must be a protocol reply.
  for await (const line of createInterface({ input: child.stdout })) {
    const { id, result } = AnswerSchema.parse(JSON.parse(line));
    answers.set(id, result);
    if (answers.size === all.length) child.stdin.end();
  }
  const [code] = await exited;
  return { code, answers: all.map((_, id) => answers.get(id)) };
}

test("still reads when the app can't be added to the list", async () => {
  await mkdir(dirname(stateFolder), { recursive: true });
  await writeFile(stateFolder, "not a folder");
  const { code, answers } = await ask(true, [
    ["tools/call", { name: "list_roots", arguments: {} }],
  ]);
  await rm(stateFolder);
  expect(code).toBe(0);
  expect(answers[1]?.structuredContent).toMatchObject({ roots: [{ path: nest }, { path: shop }] });
});

test("returns the same results for two MCP versions and exits when stdin closes", async () => {
  const call = (name: string, args: object): [string, object] => [
    "tools/call",
    { name, arguments: args },
  ];
  const requests: [string, object][] = [
    ["tools/list", {}],
    ["skills/list", {}],
    call("list_roots", {}),
    call("read_file", { path: join(nest, "resources/samples/sample.png") }),
    call("read_file", { path: join(shop, "missing.ts") }),
    call("read_file", { path: join(shop, "missing.ts"), endLine: 0 }),
    call("grep", { root: "shop", pattern: "[" }),
  ];
  const hints = (readOnlyHint: boolean, destructiveHint = false) => ({
    readOnlyHint,
    destructiveHint,
    openWorldHint: false,
  });
  const [older, newest] = await Promise.all([ask(false, requests), ask(true, requests)]);
  for (const { code, answers } of [older, newest]) {
    expect(code).toBe(0);
    const [connected, tools, skills, roots, image, missing, invalid, badPattern] = answers;
    expect(connected?.instructions?.length).toBeLessThanOrEqual(2_048);
    const opening = connected?.instructions?.slice(0, 512);
    expect(opening).toContain("call `search` first");
    expect(opening).toContain("Open the best few results before you answer.");
    expect(tools?.tools).toEqual([
      ...[
        "list_roots",
        "list_directory",
        "read_file",
        "read_files",
        "glob",
        "grep",
        "search",
        "fetch",
      ].map((name) => ({ name, annotations: hints(true) })),
      { name: "create_page", annotations: hints(false) },
      { name: "create_file", annotations: hints(false) },
      { name: "create_folder", annotations: hints(false) },
      { name: "edit_file", annotations: hints(false, true) },
      { name: "rename_page", annotations: hints(false) },
      { name: "preview_move", annotations: hints(true) },
      { name: "run_move", annotations: hints(false, true) },
      { name: "list_unfinished_transfers", annotations: hints(true) },
      { name: "finish_transfer", annotations: hints(false, true) },
    ]);
    expect(skills?.skills).toEqual([{ uri: "skill://read-nido/SKILL.md" }]);
    expect(roots?.structuredContent).toEqual({
      roots: [
        { name: "personal", kind: "nest", path: nest },
        { name: "shop", kind: "repository", path: shop },
      ],
    });
    expect(image?.content).toEqual([
      expect.objectContaining({ type: "text" }),
      expect.objectContaining({ type: "image", mimeType: "image/png" }),
    ]);
    expect(missing).toMatchObject({
      isError: true,
      content: [
        {
          text: `Unable to read \`${join(shop, "missing.ts")}\`: the path wasn't found. Use \`list_directory\` to list the parent folder.`,
        },
      ],
    });
    expect(invalid?.isError).toBe(true);
    expect(JSON.stringify(invalid?.content)).toContain("endLine");
    expect(badPattern).toMatchObject({
      isError: true,
      content: [
        {
          text: 'Unable to search the files: the regular expression has a "[" without its "]". Set `literal` to true to search for the exact text.',
        },
      ],
    });
  }
  const listed = await openConnectedApps(stateFolder).list();
  expect(listed.map(({ name }) => name).sort()).toEqual(["newest", "older"]);
  expect(older.answers.slice(1)).toEqual(newest.answers.slice(1));
});

test("exits when the connected app is killed", async () => {
  const app = spawn(
    process.execPath,
    [
      "-e",
      `const child = require("node:child_process").spawn(process.execPath, [${JSON.stringify(CLI)}, "mcp"], { stdio: ["pipe", "pipe", "inherit"] });
       child.stdout.once("data", () => console.log(child.pid));
       child.stdin.write(${JSON.stringify(`${JSON.stringify({ jsonrpc: "2.0", id: 0, method: "server/discover", params: NEWEST })}\n`)});`,
    ],
    { cwd: shop, env, stdio: ["ignore", "pipe", "inherit"] },
  );
  started.push(app);
  const [line] = await once(createInterface({ input: app.stdout }), "line");
  const pid = Number(line);
  expect(isProcessAlive(pid)).toBe(true);
  app.kill("SIGKILL");
  while (isProcessAlive(pid)) await Bun.sleep(20);
});
