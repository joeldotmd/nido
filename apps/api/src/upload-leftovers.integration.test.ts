import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createId, UPLOAD_JOURNALS_RELATIVE_DIR } from "@nido/core";
import { buildSampleHome, type SampleNest } from "@nido/core/testing";
import { sweepUploadsAtStart } from "./upload-leftovers.js";

let dir = "";
let homePath = "";
let nest: SampleNest;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-upload-leftovers-"));
  const home = await buildSampleHome(dir, { variant: "demo" });
  homePath = home.homePath;
  nest = home.nests[0]!;
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

test("puts back a Replace's old folder, removes day-old leftovers, and logs both", async () => {
  const id = createId();
  const old = `inbox/photos.nido-${createId()}.tmp`;
  const staged = `inbox/album.nido-${createId()}.tmp`;
  await mkdir(join(nest.path, old), { recursive: true });
  await mkdir(join(nest.path, staged), { recursive: true });
  const journal = join(nest.path, UPLOAD_JOURNALS_RELATIVE_DIR, `${id}.jsonl`);
  await mkdir(join(nest.path, UPLOAD_JOURNALS_RELATIVE_DIR), { recursive: true });
  await writeFile(
    journal,
    [
      { kind: "replaced", temp: old, place: "inbox/photos" },
      { kind: "staged", temp: staged, place: "inbox/album" },
    ]
      .map((line) => `${JSON.stringify(line)}\n`)
      .join(""),
  );
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  await utimes(journal, twoDaysAgo, twoDaysAgo);

  const lines: string[] = [];
  await sweepUploadsAtStart(homePath, (line) => lines.push(line));

  expect(lines).toEqual([
    `Nest personal: put back \`inbox/photos\` from an upload that didn't finish (\`${old}\`)`,
    `Nest personal: removed \`${staged}\`, left by an upload more than a day ago`,
  ]);
  const names = await readdir(join(nest.path, "inbox"));
  expect(names).toContain("photos");
  expect(names.filter((name) => name.includes(".nido-"))).toEqual([]);
});

test("logs nothing when there's nothing to clean up", async () => {
  const lines: string[] = [];
  await sweepUploadsAtStart(homePath, (line) => lines.push(line));
  expect(lines).toEqual([]);
});

test("goes on to the next Nest when one can't be swept", async () => {
  const full = await buildSampleHome(join(dir, "full"), { variant: "full" });
  const swept: string[] = [];
  const lines: string[] = [];
  await sweepUploadsAtStart(
    full.homePath,
    (line) => lines.push(line),
    async (nestRoot) => {
      swept.push(nestRoot);
      if (swept.length === 1) throw new Error("disk unreadable");
      return { restored: [], removed: ["inbox/a.nido-x.tmp"], kept: [] };
    },
  );
  expect(swept).toHaveLength(2);
  expect(lines).toEqual([
    "Nest personal: unable to clean up after stopped uploads: disk unreadable",
    "Nest work: removed `inbox/a.nido-x.tmp`, left by an upload more than a day ago",
  ]);
});

test("logs an old folder it has to keep", async () => {
  const lines: string[] = [];
  await sweepUploadsAtStart(
    homePath,
    (line) => lines.push(line),
    async () => ({
      restored: [],
      removed: [],
      kept: [{ temp: "inbox/photos.nido-x.tmp", place: "inbox/photos" }],
    }),
  );
  expect(lines).toEqual([
    "Nest personal: kept `inbox/photos.nido-x.tmp`, the old `inbox/photos` from an upload that didn't finish; something else has its name now, so it can't go back",
  ]);
});
