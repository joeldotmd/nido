import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  copyFile,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultSettings } from "../settings/settings-keys.js";
import {
  audioDetailsLimitsFromSettings,
  createAudioDetailsCache,
  readAudioDetails,
} from "./audio-details.js";
import { ContentReadError } from "./read.js";
import { ContentInspectError } from "./types.js";

const FIXTURES = fileURLToPath(new URL("../testing/fixtures", import.meta.url));
const LIMITS = audioDetailsLimitsFromSettings(defaultSettings());
let nest = "";

beforeAll(async () => {
  nest = await mkdtemp(join(tmpdir(), "nido-audio-details-"));
  for (const name of ["song.mp3", "sample.ogg", "clip.vtt"]) {
    await copyFile(join(FIXTURES, name), join(nest, name));
  }
  for (const name of ["cover.flac", "cover.m4a", "cover.ogg"]) {
    await copyFile(join(FIXTURES, "audio-tags", name), join(nest, name));
  }
});

afterAll(async () => {
  await rm(nest, { recursive: true, force: true });
});

/** A clock 10s after the file changed, so its stamp is trusted. */
const later = async (path: string) => {
  const { mtimeMs } = await stat(join(nest, path));
  return () => mtimeMs + 10_000;
};

describe("reading an audio file's details", () => {
  test("reads an MP3's tags and JPEG cover", async () => {
    const { details, cover, revision } = await readAudioDetails(nest, "song.mp3", LIMITS);
    expect(details).toMatchObject({
      title: "Evening Walk",
      artist: "Nido Sample Band",
      album: "Sample Sounds",
      cover: { mediaType: "image/jpeg", size: 5176 },
    });
    expect(details.durationSeconds).toBeCloseTo(6, 0);
    expect([...cover!.data.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(revision).toMatch(/^53790:\d+$/);
  });

  test("reads the cover from FLAC, M4A and Ogg files", async () => {
    for (const path of ["cover.flac", "cover.m4a", "cover.ogg"]) {
      const { details } = await readAudioDetails(nest, path, LIMITS);
      expect(details).toMatchObject({
        title: "Tagged",
        artist: "Tester",
        album: "Fixtures",
        cover: { mediaType: "image/png", size: 251 },
      });
      expect(details.durationSeconds).toBeGreaterThan(0);
    }
  });

  test("gives only the duration for a file without tags", async () => {
    const { details, cover } = await readAudioDetails(nest, "sample.ogg", LIMITS);
    expect(details).toEqual({
      title: null,
      artist: null,
      album: null,
      durationSeconds: 0.5,
      cover: null,
    });
    expect(cover).toBeNull();
  });

  test("leaves out details stored past the read limit", async () => {
    const { details } = await readAudioDetails(nest, "song.mp3", { ...LIMITS, readBytes: 1000 });
    expect(details).toMatchObject({ title: null, artist: null, album: null, cover: null });
  });

  test("refuses other files, missing files and symlinks", async () => {
    expect(readAudioDetails(nest, "clip.vtt", LIMITS)).rejects.toBeInstanceOf(ContentReadError);
    expect(readAudioDetails(nest, "missing.mp3", LIMITS)).rejects.toMatchObject({
      code: "not-found",
    });
    expect(readAudioDetails(nest, "../song.mp3", LIMITS)).rejects.toBeInstanceOf(
      ContentInspectError,
    );

    await symlink("song.mp3", join(nest, "song-link.mp3"));
    expect(readAudioDetails(nest, "song-link.mp3", LIMITS)).rejects.toMatchObject({
      code: "outside-root",
    });
  });
});

describe("the audio details cache", () => {
  test("reuses a trusted answer until the file or a limit changes", async () => {
    await copyFile(join(FIXTURES, "song.mp3"), join(nest, "cached.mp3"));
    const cache = createAudioDetailsCache();
    const now = await later("cached.mp3");
    const first = await readAudioDetails(nest, "cached.mp3", LIMITS, { cache, now });
    expect(await readAudioDetails(nest, "cached.mp3", LIMITS, { cache, now })).toBe(first);

    const smallerCover = { ...LIMITS, coverBytes: 1000 };
    const relimited = await readAudioDetails(nest, "cached.mp3", smallerCover, { cache, now });
    expect(relimited).not.toBe(first);
    expect(relimited.details.cover).toBeNull();

    // A same-size edit: only the modified time tells it apart.
    const bytes = await readFile(join(nest, "cached.mp3"));
    const title = bytes.indexOf("Evening Walk");
    bytes.write("Morning", title);
    await writeFile(join(nest, "cached.mp3"), bytes);
    const edit = new Date(now() - 5_000);
    await utimes(join(nest, "cached.mp3"), edit, edit);
    const edited = await readAudioDetails(nest, "cached.mp3", LIMITS, {
      cache,
      now: await later("cached.mp3"),
    });
    expect(edited.revision).not.toBe(first.revision);
    expect(edited.details.title).toBe("Morning Walk");
  });

  test("reads again when the stamp was too young to trust", async () => {
    await copyFile(join(FIXTURES, "song.mp3"), join(nest, "young.mp3"));
    const cache = createAudioDetailsCache();
    const { mtimeMs } = await stat(join(nest, "young.mp3"));
    const now = () => mtimeMs;
    const first = await readAudioDetails(nest, "young.mp3", LIMITS, { cache, now });
    expect(await readAudioDetails(nest, "young.mp3", LIMITS, { cache, now })).not.toBe(first);
  });

  test("refuses a cached file that became a symlink", async () => {
    await copyFile(join(FIXTURES, "song.mp3"), join(nest, "swapped.mp3"));
    const cache = createAudioDetailsCache();
    const now = await later("swapped.mp3");
    await readAudioDetails(nest, "swapped.mp3", LIMITS, { cache, now });
    await rm(join(nest, "swapped.mp3"));
    await symlink("song.mp3", join(nest, "swapped.mp3"));
    expect(readAudioDetails(nest, "swapped.mp3", LIMITS, { cache, now })).rejects.toMatchObject({
      code: "outside-root",
    });
  });

  test("never caches a failed read", async () => {
    await writeFile(join(nest, "empty.mp3"), "");
    const cache = createAudioDetailsCache();
    const { details } = await readAudioDetails(nest, "empty.mp3", LIMITS, { cache });
    expect(details.title).toBeNull();
  });
});
