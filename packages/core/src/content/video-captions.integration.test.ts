import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContentReadError } from "./read.js";
import { findVideoCaptions } from "./video-captions.js";

let nest = "";

beforeAll(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-video-captions-"));
  await mkdir(join(nest, "media"));
  for (const name of [
    "clip.webm",
    "clip.vtt",
    "holiday.mp4",
    "holiday.VTT",
    "plain.webm",
    "plain.srt",
    "plain-extra.vtt",
    "my.clip.mov",
    "my.clip.vtt",
    "linked.webm",
  ]) {
    await writeFile(join(nest, "media", name), "");
  }
  await mkdir(join(nest, "media", "folder.webm"));
  await mkdir(join(nest, "media", "nested.vtt"));
  await writeFile(join(nest, "media", "nested.webm"), "");
  await writeFile(join(nest, "top.webm"), "");
  await writeFile(join(nest, "top.vtt"), "");
  await symlink("clip.vtt", join(nest, "media", "linked.vtt"));
  await symlink("clip.webm", join(nest, "media", "clip-link.webm"));
});

afterAll(async () => {
  await rm(nest, { recursive: true, force: true });
});

describe("finding a video's captions", () => {
  test("finds the .vtt file with the same base name", async () => {
    expect(await findVideoCaptions(nest, "media/clip.webm")).toEqual({ path: "media/clip.vtt" });
    expect(await findVideoCaptions(nest, "media/my.clip.mov")).toEqual({
      path: "media/my.clip.vtt",
    });
    expect(await findVideoCaptions(nest, "top.webm")).toEqual({ path: "top.vtt" });
  });

  test("matches the extension in any letter case", async () => {
    expect(await findVideoCaptions(nest, "media/holiday.mp4")).toEqual({
      path: "media/holiday.VTT",
    });
  });

  test("finds nothing without one, or when it's a folder or a symlink", async () => {
    for (const path of ["media/plain.webm", "media/nested.webm", "media/linked.webm"]) {
      expect(await findVideoCaptions(nest, path)).toEqual({ path: null });
    }
  });

  test("refuses other files, folders, missing videos, symlinks and paths outside the Nest", async () => {
    expect(findVideoCaptions(nest, "media/clip.vtt")).rejects.toBeInstanceOf(ContentReadError);
    expect(findVideoCaptions(nest, "media/folder.webm")).rejects.toBeInstanceOf(ContentReadError);
    expect(findVideoCaptions(nest, "media/missing.webm")).rejects.toMatchObject({
      code: "not-found",
    });
    expect(findVideoCaptions(nest, "media/clip-link.webm")).rejects.toMatchObject({
      code: "outside-root",
    });
    expect(findVideoCaptions(nest, "../clip.webm")).rejects.toMatchObject({
      code: "outside-root",
    });
  });
});
