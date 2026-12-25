import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultSettings } from "../settings/settings-keys.js";
import { buildSampleHome, type SampleNest } from "../testing/sample-home.js";
import { readItemText, textLimitsFromSettings } from "./text-read.js";
import { ContentInspectError } from "./types.js";

const MB = 1_048_576;
let dir = "";
let nest: SampleNest;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-text-read-"));
  nest = (await buildSampleHome(dir, { variant: "demo" })).nests[0]!;
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const limitsFor = (warnAboveMB: number, downloadOnlyAboveMB: number) =>
  textLimitsFromSettings({
    ...defaultSettings(),
    "source.warnAboveMB": warnAboveMB,
    "source.downloadOnlyAboveMB": downloadOnlyAboveMB,
  });

describe("reading a file's text", () => {
  test("takes both limits from settings, in bytes", () => {
    expect(textLimitsFromSettings(defaultSettings())).toEqual({
      warnAboveBytes: 5 * MB,
      downloadOnlyAboveBytes: 50 * MB,
    });
    expect(limitsFor(0.5, 2)).toEqual({ warnAboveBytes: MB / 2, downloadOnlyAboveBytes: 2 * MB });
  });

  test("reads text with its size and revision, and names binary files", async () => {
    const limits = textLimitsFromSettings(defaultSettings());
    const read = await readItemText(nest.path, "resources/samples/notes.txt", { limits });
    expect(read).toMatchObject({ kind: "text", text: "Plain text.\n", size: 12 });
    expect(read.kind === "text" && read.revision).toMatch(/^12:\d+$/);
    expect(await readItemText(nest.path, "resources/samples/sample.png", { limits })).toMatchObject(
      { kind: "binary" },
    );
  });

  test("asks before reading above the warn limit, and never reads above download-only", async () => {
    await writeFile(join(nest.path, "inbox/long.txt"), "a".repeat(MB));
    const small = limitsFor(0.5, 4);
    expect(await readItemText(nest.path, "inbox/long.txt", { limits: small })).toEqual({
      kind: "large",
      size: MB,
      limits: small,
    });
    const forced = await readItemText(nest.path, "inbox/long.txt", { limits: small, force: true });
    expect(forced).toMatchObject({ kind: "text", size: MB });

    const lower = limitsFor(0.25, 0.5);
    expect(await readItemText(nest.path, "inbox/long.txt", { limits: lower, force: true })).toEqual(
      { kind: "too-large", size: MB, limits: lower },
    );
  });

  test("names a binary file over the limits without reading it all", async () => {
    // The sample's sparse 6 MB file is all zero bytes, over the 5 MB default.
    const oversized = "resources/samples/oversized.bin";
    const binary = { kind: "binary", size: 6 * MB } as const;
    const defaults = textLimitsFromSettings(defaultSettings());
    expect(await readItemText(nest.path, oversized, { limits: defaults })).toEqual(binary);
    expect(await readItemText(nest.path, oversized, { limits: limitsFor(1, 4) })).toEqual(binary);

    // Only its first bytes count: text that ends in a zero byte waits for Open anyway.
    await writeFile(join(nest.path, "inbox/late-zero.txt"), `${"a".repeat(MB)}\0`);
    const small = limitsFor(0.5, 4);
    expect(await readItemText(nest.path, "inbox/late-zero.txt", { limits: small })).toMatchObject({
      kind: "large",
    });
  });

  test("refuses a symlink", async () => {
    await symlink("notes.txt", join(nest.path, "resources/samples/notes-link.txt"));
    const limits = textLimitsFromSettings(defaultSettings());
    const error = await readItemText(nest.path, "resources/samples/notes-link.txt", {
      limits,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ContentInspectError);
    expect(error).toMatchObject({ code: "outside-root" });
  });
});
