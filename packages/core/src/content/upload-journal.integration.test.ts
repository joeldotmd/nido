import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nidoTempName } from "../filesystem/nest-exclusions.js";
import { createId } from "../utils/id.js";
import {
  sweepUploadLeftovers,
  UPLOAD_JOURNALS_RELATIVE_DIR,
  UploadJournal,
} from "./upload-journal.js";
import { parseUploadPlan, receiveUpload, type UploadFile } from "./upload.js";

let dir = "";
let nest = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-upload-journal-"));
  nest = join(dir, "nest");
  await mkdir(join(nest, ".nido"), { recursive: true });
  await mkdir(join(nest, "docs"), { recursive: true });
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const DAY = 24 * 60 * 60 * 1000;
const twoDaysOn = () => new Date(Date.now() + 2 * DAY);
const temp = (name: string) => nidoTempName(name, createId());
const at = (path: string) => join(nest, path);
const namesIn = async (path: string) => (await readdir(at(path))).sort();
const journals = async () => readdir(at(UPLOAD_JOURNALS_RELATIVE_DIR)).catch(() => []);

async function* filesOf(files: Record<string, string>): AsyncGenerator<UploadFile> {
  for (const [path, text] of Object.entries(files)) {
    yield {
      path,
      content: (async function* () {
        yield Buffer.from(text);
      })(),
    };
  }
}

describe("an upload's journal", () => {
  test("is gone once the upload finishes or fails", async () => {
    await writeFile(at("docs/a.txt"), "old");
    const upload = (choices: Record<string, "replace">, files: Record<string, string>) =>
      receiveUpload(nest, parseUploadPlan({ folder: "docs", choices }), filesOf(files), {
        authority: "local-api",
      });
    await upload({ "a.txt": "replace", album: "replace" }, { "a.txt": "new", "album/b.txt": "b" });
    await upload({}, { "a.txt": "taken, no choice" }).catch(() => undefined);
    expect(await journals()).toEqual([]);
    expect(await namesIn("docs")).toEqual(["a.txt", "album"]);
  });
});

describe("the journal itself", () => {
  test("stays while one of its temp items is left, and goes once none is", async () => {
    const staged = `docs/${temp("a.txt")}`;
    const journal = new UploadJournal(nest);
    await journal.note("staged", at(staged), at("docs/a.txt"));
    await writeFile(at(staged), "a");
    await journal.close();
    expect(await journals()).toHaveLength(1);
    await rm(at(staged));
    await journal.close();
    expect(await journals()).toEqual([]);
  });

  test("notes only the staged item for a Replace: the old one goes to trash", async () => {
    await mkdir(at("docs/photos"));
    const note = spyOn(UploadJournal.prototype, "note");
    try {
      await receiveUpload(
        nest,
        parseUploadPlan({ folder: "docs", choices: { photos: "replace" } }),
        filesOf({ "photos/new.png": "new" }),
        { authority: "local-api" },
      );
      const kinds = note.mock.calls.map(([kind, , place]) => `${kind} ${place}`);
      expect(kinds).toEqual([`staged ${at("docs/photos")}`]);
    } finally {
      note.mockRestore();
    }
  });
});

describe("sweeping upload leftovers", () => {
  test("puts back an old folder a Replace moved aside, when its place is empty", async () => {
    const old = `docs/${temp("photos")}`;
    const journal = new UploadJournal(nest);
    await journal.note("replaced", at(old), at("docs/photos"));
    await mkdir(at(old));
    await writeFile(at(`${old}/one.png`), "one");
    expect(await sweepUploadLeftovers(nest)).toEqual({
      restored: [{ from: old, to: "docs/photos" }],
      removed: [],
      kept: [],
    });
    expect(await readFile(at("docs/photos/one.png"), "utf8")).toBe("one");
    expect(await namesIn("docs")).toEqual(["photos"]);
  });

  test("keeps a recent upload's leftovers, and removes them after a day", async () => {
    const staged = `docs/${temp("album")}`;
    const old = `docs/${temp("report.pdf")}`;
    const journal = new UploadJournal(nest);
    await journal.note("staged", at(staged), at("docs/album"));
    await journal.note("replaced", at(old), at("docs/report.pdf"));
    await journal.note("placed", at(old), at("docs/report.pdf"));
    await mkdir(at(staged));
    await writeFile(at(old), "old report");
    await writeFile(at("docs/report.pdf"), "new report");

    expect(await sweepUploadLeftovers(nest)).toEqual({ restored: [], removed: [], kept: [] });
    expect(await journals()).toHaveLength(1);

    expect(await sweepUploadLeftovers(nest, { now: twoDaysOn })).toEqual({
      restored: [],
      removed: [staged, old],
      kept: [],
    });
    expect(await namesIn("docs")).toEqual(["report.pdf"]);
    expect(await readFile(at("docs/report.pdf"), "utf8")).toBe("new report");
    expect(await journals()).toEqual([]);
  });

  test("never removes a name a person can see, or anything outside the Nest", async () => {
    await writeFile(at("docs/visible.txt"), "mine");
    await writeFile(join(dir, temp("outside")), "outside");
    const outside = (await readdir(dir)).find((name) => name.startsWith("outside"))!;
    await mkdir(at(UPLOAD_JOURNALS_RELATIVE_DIR), { recursive: true });
    const lines = [
      { kind: "staged", temp: "docs/visible.txt", place: "docs/visible.txt" },
      { kind: "replaced", temp: "docs/visible.txt", place: "docs/gone" },
      { kind: "staged", temp: `../${outside}`, place: "docs/x" },
    ];
    await writeFile(
      at(`${UPLOAD_JOURNALS_RELATIVE_DIR}/${createId()}.jsonl`),
      // The last line was cut short by a crash.
      `${lines.map((line) => JSON.stringify(line)).join("\n")}\n{"kind":"sta`,
    );
    expect(await sweepUploadLeftovers(nest, { now: twoDaysOn })).toEqual({
      restored: [],
      removed: [],
      kept: [],
    });
    expect(await namesIn("docs")).toEqual(["visible.txt"]);
    expect(await readdir(dir)).toContain(outside);
  });

  test("does nothing in a Nest with no journals", async () => {
    expect(await sweepUploadLeftovers(nest)).toEqual({ restored: [], removed: [], kept: [] });
  });

  test("never puts back an old folder once its new one took its place, even if that moved", async () => {
    const old = `docs/${temp("pics")}`;
    const journal = new UploadJournal(nest);
    await journal.note("replaced", at(old), at("docs/pics"));
    await journal.note("placed", at(old), at("docs/pics"));
    // Stopped while the old folder was being deleted; then the new `pics` was renamed.
    await mkdir(at(old));
    await writeFile(at(`${old}/left.png`), "half deleted");
    await mkdir(at("docs/pictures"));
    expect(await sweepUploadLeftovers(nest)).toEqual({ restored: [], removed: [], kept: [] });
    expect(await namesIn("docs")).toEqual([old.slice(5), "pictures"].sort());
    expect(await sweepUploadLeftovers(nest, { now: twoDaysOn })).toEqual({
      restored: [],
      removed: [old],
      kept: [],
    });
    expect(await namesIn("docs")).toEqual(["pictures"]);
  });

  test("keeps an old folder that can't go back, and never removes it", async () => {
    const old = `docs/${temp("photos")}`;
    const journal = new UploadJournal(nest);
    await journal.note("replaced", at(old), at("docs/photos"));
    // Stopped between the two renames, and something else took the name since.
    await mkdir(at(old));
    await writeFile(at(`${old}/one.png`), "one");
    await writeFile(at("docs/photos"), "something else");
    const keptResult = { restored: [], removed: [], kept: [{ temp: old, place: "docs/photos" }] };
    expect(await sweepUploadLeftovers(nest)).toEqual(keptResult);
    expect(await sweepUploadLeftovers(nest, { now: twoDaysOn })).toEqual(keptResult);
    expect(await readFile(at(`${old}/one.png`), "utf8")).toBe("one");
    expect(await journals()).toHaveLength(1);
  });

  test("leaves a line that can't be read for later, and still reads the rest", async () => {
    const staged = `docs/${temp("a.txt")}`;
    const journal = new UploadJournal(nest);
    await journal.note("staged", at(staged), at("docs/a.txt"));
    await writeFile(at(staged), "half");
    const [name] = await journals();
    await appendFile(at(`${UPLOAD_JOURNALS_RELATIVE_DIR}/${name}`), "not json\n");
    expect((await sweepUploadLeftovers(nest, { now: twoDaysOn })).removed).toEqual([staged]);
  });
});
