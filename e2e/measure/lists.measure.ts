// Times what Nest lists cost: catalog walks, Projects, Pages, name search, a prototype tree with
// Page heads and watcher startup. Run with `bun run measure:lists`; it isn't part of `check` or
// `ci`. Use `--nest <path>` or the first Nest in a temporary sample Home. `--runs <n>` defaults to
// 3 and `--json` prints one object.
//
// Print only numbers, never names from the Nest. Never write to the Nest. Exit 1 if anything under
// its `.nido` changes during measurement.
import { lstat, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  createPageHeadCache,
  findItemsByName,
  listPagesByFolder,
  listProjects,
  readNestCatalog,
  watchDirectoryTree,
  type PageHeadCache,
} from "@nido/core";
import { buildSampleHome } from "@nido/core/testing";
import { nodeFileSystem } from "../../packages/core/src/filesystem/filesystem.js";
import { readPageHead } from "../../packages/core/src/content/page-head-cache.js";

type TreeNode = {
  path: string;
  folder: boolean;
  size: string;
  mtimeNs: string;
  mtimeMs: number;
  children: TreeNode[];
};

// A refusal whose message is safe to print: it names no file in the Nest.
class Unable extends Error {}

const { values } = parseArgs({
  options: { nest: { type: "string" }, json: { type: "boolean" }, runs: { type: "string" } },
});
const runs = Number(values.runs ?? 3);
if (!Number.isInteger(runs) || runs < 1) {
  console.error(`Unable to measure: --runs must be a positive whole number, not ${values.runs}.`);
  process.exit(1);
}

/** Runs `task` on every item, at most `limit` at a time. */
async function eachLimited<T>(items: T[], limit: number, task: (item: T) => Promise<unknown>) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await task(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * Every entry below `root` with its size and modified time, as the tree prototype would hold it.
 * Skips `.nido` and doesn't follow symlinks, as `watchDirectoryTree` does. Folders are read 64 at
 * a time, and each folder's entries are `lstat`ed together.
 */
async function buildTree(root: string): Promise<TreeNode> {
  const top: TreeNode = {
    path: root,
    folder: true,
    size: "0",
    mtimeNs: "0",
    mtimeMs: 0,
    children: [],
  };
  let pending = [top];
  while (pending.length > 0) {
    const found: TreeNode[] = [];
    await eachLimited(pending, 64, async (folder) => {
      const names = (await readdir(folder.path)).filter((name) => name !== ".nido");
      folder.children = await Promise.all(
        names.map(async (name) => {
          const path = join(folder.path, name);
          const stat = await lstat(path, { bigint: true });
          const node: TreeNode = {
            path,
            folder: stat.isDirectory(),
            size: String(stat.size),
            mtimeNs: String(stat.mtimeNs),
            mtimeMs: Number(stat.mtimeMs),
            children: [],
          };
          if (node.folder) found.push(node);
          return node;
        }),
      );
    });
    pending = found;
  }
  return top;
}

function* nodesOf(node: TreeNode): Generator<TreeNode> {
  for (const child of node.children) {
    yield child;
    yield* nodesOf(child);
  }
}

/**
 * The read-only guard: every entry under `.nido` with its kind, size and modified time. Two
 * snapshots that differ mean something wrote there while we measured, so the numbers may include
 * that work and the script can't promise it left the Nest alone.
 */
async function nidoSnapshot(nest: string): Promise<string> {
  const entries = await readdir(join(nest, ".nido"), { recursive: true });
  const lines = await Promise.all(
    entries.map(async (entry) => {
      const stat = await lstat(join(nest, ".nido", entry), { bigint: true });
      return `${entry}\t${stat.isDirectory()}\t${stat.size}\t${stat.mtimeNs}`;
    }),
  );
  return lines.sort().join("\n");
}

async function timed<T>(work: () => Promise<T>): Promise<[T, number]> {
  const start = performance.now();
  const value = await work();
  return [value, performance.now() - start];
}

function heapUsed(): number {
  Bun.gc(true);
  return process.memoryUsage().heapUsed;
}

const median = (values: number[]) =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;

/** One run of every phase. */
async function measureOnce(nest: string) {
  const [catalog, walk] = await timed(() => readNestCatalog(nest, undefined, { fresh: true }));
  const headCache = createPageHeadCache();
  const [, projectsCold] = await timed(() => listProjects(nest, { catalog, headCache }));
  const [, projectsWarm] = await timed(() => listProjects(nest, { catalog, headCache }));
  const [, pages] = await timed(() => listPagesByFolder(nest, { catalog, headCache }));
  const [, find] = await timed(() => findItemsByName(nest, "plan", { catalog, headCache }));

  const heapBefore = heapUsed();
  const [tree, build] = await timed(() => buildTree(nest));
  const treeBytes = heapUsed() - heapBefore;
  const nodes = [...nodesOf(tree)];
  const markdown = nodes.filter((node) => !node.folder && node.path.endsWith(".md"));
  const heads: PageHeadCache = createPageHeadCache();
  const readHeads = () =>
    eachLimited(markdown, 32, (node) => readPageHead(node.path, node, nodeFileSystem, heads));
  const [, headsCold] = await timed(readHeads);
  const treeWithHeadsBytes = heapUsed() - heapBefore;
  const [, headsWarm] = await timed(readHeads);

  const [watch, watchStart] = await timed(() => watchDirectoryTree(nest, () => {}));
  watch.close();

  const folders = nodes.filter((node) => node.folder).length;
  // `watchDirectoryTree` doesn't say how many watchers it opened, so this follows its rule: one per
  // folder, the top folder too, and on macOS and Windows one more, recursive, on the top folder.
  const recursive = process.platform === "darwin" || process.platform === "win32" ? 1 : 0;
  return {
    times: {
      walk,
      projectsCold,
      projectsWarm,
      pages,
      find,
      build,
      headsCold,
      headsWarm,
      watchStart,
    },
    counts: { nodes: nodes.length, folders, watchers: folders + 1 + recursive },
    heap: { treeBytes, treeWithHeadsBytes },
  };
}

async function measureNest(nest: string) {
  const nido = await lstat(join(nest, ".nido")).catch(() => null);
  if (!nido?.isDirectory()) {
    throw new Unable(
      `Unable to measure \`${nest}\`: it has no \`.nido\` folder, so it isn't a Nest's top folder.`,
    );
  }
  const before = await nidoSnapshot(nest);
  const results: Awaited<ReturnType<typeof measureOnce>>[] = [];
  for (let run = 0; run < runs; run++) results.push(await measureOnce(nest));
  if ((await nidoSnapshot(nest)) !== before) {
    throw new Unable(
      "Unable to vouch for these numbers: files under `.nido` changed while measuring. Is the background monitor running for this Nest?",
    );
  }
  const index = await lstat(join(nest, ".nido", "catalog", "index.json")).catch(() => null);
  const middle = (pick: (result: (typeof results)[number]) => number) => median(results.map(pick));
  return {
    first: results[0]!.times,
    report: {
      walkFirstMs: results[0]!.times.walk,
      walkMs: middle((r) => r.times.walk),
      projectsColdMs: middle((r) => r.times.projectsCold),
      projectsWarmMs: middle((r) => r.times.projectsWarm),
      pagesMs: middle((r) => r.times.pages),
      findMs: middle((r) => r.times.find),
      buildMs: middle((r) => r.times.build),
      nodes: results[0]!.counts.nodes,
      folders: results[0]!.counts.folders,
      headsColdMs: middle((r) => r.times.headsCold),
      headsWarmMs: middle((r) => r.times.headsWarm),
      treeBytes: middle((r) => r.heap.treeBytes),
      treeWithHeadsBytes: middle((r) => r.heap.treeWithHeadsBytes),
      watchers: results[0]!.counts.watchers,
      watchStartMs: middle((r) => r.times.watchStart),
      indexBytes: index?.isFile() ? index.size : null,
      // Left empty: nothing times a catalog check yet.
      checkMs: null as number | null,
    },
  };
}

function printTable({ first, report }: Awaited<ReturnType<typeof measureNest>>) {
  const ms = (value: number) => `${Math.round(value).toLocaleString("en")} ms`;
  const mb = (value: number | null) => (value === null ? "none" : `${(value / 1e6).toFixed(1)} MB`);
  const rows: [string, string, string][] = [
    ["Walk", ms(first.walk), ms(report.walkMs)],
    ["Projects, cold heads", ms(first.projectsCold), ms(report.projectsColdMs)],
    ["Projects, warm heads", ms(first.projectsWarm), ms(report.projectsWarmMs)],
    ["Pages", ms(first.pages), ms(report.pagesMs)],
    ["Find", ms(first.find), ms(report.findMs)],
    ["Tree", ms(first.build), ms(report.buildMs)],
    ["Heads, cold", ms(first.headsCold), ms(report.headsColdMs)],
    ["Heads, warm", ms(first.headsWarm), ms(report.headsWarmMs)],
    ["Watch start", ms(first.watchStart), ms(report.watchStartMs)],
  ];
  console.log(`${runs} runs. Time: first run, median.`);
  for (const [name, firstRun, middle] of rows) {
    console.log(`${name.padEnd(22)}${firstRun.padStart(10)}${middle.padStart(10)}`);
  }
  const count = (value: number) => value.toLocaleString("en");
  console.log(
    `Entries ${count(report.nodes)}, folders ${count(report.folders)}, watchers ${count(report.watchers)}`,
  );
  console.log(
    `Heap: tree ${mb(report.treeBytes)}, with heads ${mb(report.treeWithHeadsBytes)}. Index ${mb(report.indexBytes)}.`,
  );
}

let sampleDir: string | null = null;
try {
  let nest = values.nest;
  if (nest === undefined) {
    sampleDir = await mkdtemp(join(tmpdir(), "nido-measure-"));
    nest = (await buildSampleHome(sampleDir, { variant: "full" })).nests[0]!.path;
  }
  const result = await measureNest(nest);
  if (values.json) console.log(JSON.stringify(result.report));
  else printTable(result);
} catch (error) {
  // Other errors show only their code: their message could name a file in the Nest.
  const code = (error as { code?: unknown }).code;
  console.error(
    error instanceof Unable
      ? error.message
      : `Unable to finish measuring: ${typeof code === "string" ? code : "unexpected error"}.`,
  );
  process.exitCode = 1;
} finally {
  if (sampleDir !== null) await rm(sampleDir, { recursive: true, force: true });
}
