// Times a move's preview with its link edits, on a throwaway Nest shaped like a large real one:
// projects of Markdown files whose links are mostly full-path wiki links into their own project, a
// few into others, and relative Markdown links. Plans a move of the largest project to another
// folder, moving nothing, and times `planContentTransfer`. `--files <n>` sets the Markdown files
// (default 4,900), `--kb <n>` their size (default 20), `--runs <n>` the runs (default 3), and
// `--json` prints one JSON object.
// Run with `bun run measure:move-links`; it isn't part of `check` or `ci`. It deletes its Nest.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { planContentTransfer } from "@nido/core";

const { values } = parseArgs({
  options: {
    files: { type: "string" },
    kb: { type: "string" },
    runs: { type: "string" },
    json: { type: "boolean" },
  },
});

function whole(name: string, value: string | undefined, fallback: number): number {
  const number = Number(value ?? fallback);
  if (!Number.isInteger(number) || number < 1) {
    console.error(`Unable to measure: --${name} must be a positive whole number, not ${value}.`);
    process.exit(1);
  }
  return number;
}

const fileCount = whole("files", values.files, 4_900);
const kilobytes = whole("kb", values.kb, 20);
const runs = whole("runs", values.runs, 3);

/** The same numbers on every run, so runs and machines compare. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

/** Projects by share of the files: one large, a few medium, many small, as in a real Nest. */
const SHARES = [0.3, 0.15, 0.12, 0.1, 0.08, 0.06, 0.05, 0.04, 0.04, 0.03, 0.02, 0.01];
/** Of the files, the share that holds links. */
const LINKED = 0.3;

type Nest = { root: string; largest: string; links: number; bytes: number };

async function buildNest(root: string): Promise<Nest> {
  const next = random(42);
  const projects = SHARES.map((share, index) => ({
    name: `project-${index + 1}`,
    files: Math.max(2, Math.round(share * fileCount)),
  }));
  const pathOf = (project: number, file: number) =>
    `projects/${projects[project]!.name}/notes/topic-${file % 20}/note-${file}`;
  const filler = `${"Words of a note that link to nothing at all. ".repeat(24)}\n\n`;
  const body = filler.repeat(Math.max(1, Math.round((kilobytes * 1024) / filler.length)));
  await mkdir(join(root, ".nido"), { recursive: true });
  await mkdir(join(root, "work", "projects"), { recursive: true });
  let links = 0;
  let bytes = 0;
  for (const [project, { files }] of projects.entries()) {
    for (let file = 0; file < files; file++) {
      const lines: string[] = [];
      if (next() < LINKED) {
        for (let link = 0; link < 10; link++) {
          lines.push(`- [[${pathOf(project, Math.floor(next() * files))}|Note]]`);
        }
        const other = Math.floor(next() * projects.length);
        lines.push(`- [[${pathOf(other, Math.floor(next() * projects[other]!.files))}]]`);
        for (let link = 0; link < 5; link++) {
          const target = Math.floor(next() * files);
          lines.push(`- [Note](../topic-${target % 20}/note-${target}.md)`);
        }
        links += lines.length;
      }
      const text = `# Note ${file}\n\n${body}${lines.join("\n")}\n`;
      const path = join(root, `${pathOf(project, file)}.md`);
      await mkdir(join(path, ".."), { recursive: true });
      await writeFile(path, text);
      bytes += Buffer.byteLength(text);
    }
  }
  return { root, largest: `projects/${projects[0]!.name}`, links, bytes };
}

const median = (numbers: number[]) =>
  numbers.toSorted((a, b) => a - b)[Math.floor(numbers.length / 2)]!;

const folder = await mkdtemp(join(tmpdir(), "nido-measure-move-links-"));
try {
  const nest = await buildNest(folder);
  const times: number[] = [];
  let plan: Awaited<ReturnType<typeof planContentTransfer>> | null = null;
  for (let run = 0; run < runs; run++) {
    const start = performance.now();
    plan = await planContentTransfer(
      "move",
      nest.root,
      nest.largest,
      nest.root,
      `work/${nest.largest}`,
    );
    times.push(performance.now() - start);
  }
  if (plan?.status !== "ready" || !plan.links) {
    throw new Error(`the move wasn't ready: ${plan?.conflicts.map((c) => c.code).join(", ")}`);
  }
  const edits = plan.links.files.reduce((sum, file) => sum + file.edits.length, 0);
  const report = {
    markdownFiles: fileCount,
    megabytes: Number((nest.bytes / 1e6).toFixed(1)),
    links: nest.links,
    movedEntries: plan.snapshot?.entries.length ?? 0,
    linkEdits: edits,
    filesEdited: plan.links.files.length,
    previewFirstMs: Math.round(times[0]!),
    previewMs: Math.round(median(times)),
  };
  if (values.json) console.log(JSON.stringify(report));
  else {
    const count = (value: number) => value.toLocaleString("en");
    console.log(
      `Nest: ${count(report.markdownFiles)} Markdown files, ${report.megabytes} MB, ${count(report.links)} links.`,
    );
    console.log(
      `Move of the largest project: ${count(report.movedEntries)} entries, ${count(edits)} link edits in ${count(report.filesEdited)} files.`,
    );
    console.log(
      `Preview (${runs} runs): first ${count(report.previewFirstMs)} ms, median ${count(report.previewMs)} ms.`,
    );
  }
} catch (error) {
  console.error(`Unable to finish measuring: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  await rm(folder, { recursive: true, force: true });
}
