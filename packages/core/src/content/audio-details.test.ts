import { describe, expect, test } from "bun:test";
import { Readable } from "node:stream";
import { defaultSettings } from "../settings/settings-keys.js";
import {
  audioDetailsLimitsFromSettings,
  cleanTagText,
  coverMediaType,
  createAudioDetailsCache,
  parseAudioDetails,
  type AudioDetailsRead,
} from "./audio-details.js";

const MB = 1_048_576;
const LIMITS = { readBytes: 16 * MB, coverBytes: 5 * MB };
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const ascii = (text: string) => new TextEncoder().encode(text);
const utf8 = ascii;

function syncsafe(size: number): number[] {
  return [(size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f];
}

function frame(id: string, body: Uint8Array): Uint8Array {
  return Uint8Array.from([...ascii(id), ...syncsafe(body.length), 0, 0, ...body]);
}

/** A UTF-8 text frame. */
const text = (id: string, value: string) => frame(id, Uint8Array.from([3, ...utf8(value), 0]));

/** A front cover picture frame. */
const picture = (mimeType: string, data: Uint8Array) =>
  frame("APIC", Uint8Array.from([3, ...ascii(mimeType), 0, 3, 0, ...data]));

/** An ID3v2.4 tag holding `frames`, as an MP3 file starts. */
function id3(...frames: Uint8Array[]): Uint8Array {
  const body = frames.flatMap((f) => [...f]);
  return Uint8Array.from([...ascii("ID3"), 4, 0, 0, ...syncsafe(body.length), ...body]);
}

// A byte stream, as a file's read stream is; an object-mode stream isn't one.
const parse = (bytes: Uint8Array, limits = LIMITS, name = "song.mp3") =>
  parseAudioDetails(
    Readable.from([Buffer.from(bytes)], { objectMode: false }),
    { name, size: bytes.length },
    limits,
  );

describe("audio details limits", () => {
  test("come from settings, in bytes", () => {
    expect(audioDetailsLimitsFromSettings(defaultSettings())).toEqual({
      readBytes: 16 * MB,
      coverBytes: 5 * MB,
    });
    expect(
      audioDetailsLimitsFromSettings({
        "preview.audioDetailsLimitMB": 0.5,
        "preview.coverArtLimitMB": 0.25,
      }),
    ).toEqual({ readBytes: MB / 2, coverBytes: MB / 4 });
  });
});

describe("reading audio details", () => {
  test("reads the title, artist, album and a front cover", async () => {
    const { details, cover } = await parse(
      id3(
        text("TIT2", "Evening Walk"),
        text("TPE1", "Band"),
        text("TALB", "Album"),
        picture("image/png", PNG),
      ),
    );
    expect(details).toMatchObject({
      title: "Evening Walk",
      artist: "Band",
      album: "Album",
      cover: { mediaType: "image/png", size: PNG.length },
    });
    expect(cover?.data).toEqual(PNG);
  });

  test("takes a cover's type from its bytes, not from the tag", async () => {
    const { details } = await parse(id3(text("TIT2", "Song"), picture("image/png", JPEG)));
    expect(details.cover).toEqual({ mediaType: "image/jpeg", size: JPEG.length });
  });

  test("leaves out an SVG cover, whatever the tag calls it", async () => {
    const svg = ascii('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    for (const mimeType of ["image/svg+xml", "image/png"]) {
      const { details, cover } = await parse(id3(text("TIT2", "Song"), picture(mimeType, svg)));
      expect(details.title).toBe("Song");
      expect(details.cover).toBeNull();
      expect(cover).toBeNull();
    }
  });

  test("leaves out a cover over the cover limit and keeps the text", async () => {
    const bytes = id3(text("TIT2", "Song"), picture("image/png", PNG));
    const over = await parse(bytes, { ...LIMITS, coverBytes: PNG.length - 1 });
    expect(over.details).toMatchObject({ title: "Song", cover: null });
    expect(over.cover).toBeNull();
    const at = await parse(bytes, { ...LIMITS, coverBytes: PNG.length });
    expect(at.details.cover).toEqual({ mediaType: "image/png", size: PNG.length });
  });

  test("cleans tag text of control characters and cuts it to 500 characters", async () => {
    const long = "é".repeat(600);
    const { details } = await parse(
      id3(text("TIT2", "  Line one\nLine\u0007two\u0085 "), text("TPE1", long), text("TALB", "\t")),
    );
    expect(details.title).toBe("Line one Line two");
    expect(details.artist).toBe("é".repeat(500));
    expect(details.album).toBeNull();
  });

  test("gives empty details for a cut-off tag or bytes that aren't audio", async () => {
    const whole = id3(text("TIT2", "Song"), picture("image/png", PNG));
    for (const bytes of [whole.subarray(0, 20), ascii("not audio at all"), new Uint8Array()]) {
      const { details, cover } = await parse(bytes);
      expect(details).toEqual({
        title: null,
        artist: null,
        album: null,
        durationSeconds: null,
        cover: null,
      });
      expect(cover).toBeNull();
    }
  });
});

describe("cover types", () => {
  test("knows JPEG, PNG, GIF and WebP by their bytes, and nothing else", () => {
    expect(coverMediaType(JPEG)).toBe("image/jpeg");
    expect(coverMediaType(PNG)).toBe("image/png");
    expect(coverMediaType(ascii("GIF89a..."))).toBe("image/gif");
    expect(coverMediaType(ascii("GIF87a..."))).toBe("image/gif");
    expect(coverMediaType(ascii("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(coverMediaType(ascii("RIFF\0\0\0\0WAVEfmt "))).toBeNull();
    expect(coverMediaType(ascii("<svg/>"))).toBeNull();
    expect(coverMediaType(new Uint8Array())).toBeNull();
  });
});

describe("tag text", () => {
  test("is null when missing or empty", () => {
    expect(cleanTagText(undefined)).toBeNull();
    expect(cleanTagText(" \u0000 ")).toBeNull();
    expect(cleanTagText("A")).toBe("A");
  });
});

describe("the audio details cache", () => {
  const read = (coverSize: number): AudioDetailsRead => ({
    details: { title: null, artist: null, album: null, durationSeconds: null, cover: null },
    cover: coverSize ? { mediaType: "image/png", data: new Uint8Array(coverSize) } : null,
    revision: "1:1",
  });
  const entry = (coverSize = 0) => ({ stamp: "1:1|1|1", trusted: true, read: read(coverSize) });

  test("drops the least recently used file past 200 files", () => {
    const cache = createAudioDetailsCache();
    for (let n = 0; n < 200; n++) cache.set(`file-${n}`, entry());
    cache.get("file-0");
    cache.set("file-200", entry());
    expect(cache.get("file-0")).toBeDefined();
    expect(cache.get("file-1")).toBeUndefined();
    expect(cache.get("file-200")).toBeDefined();
  });

  test("keeps at most 64 MiB of covers, and never a larger cover alone", () => {
    const cache = createAudioDetailsCache();
    cache.set("a", entry(30 * MB));
    cache.set("b", entry(30 * MB));
    cache.set("c", entry(30 * MB));
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("b")).toBeDefined();
    expect(cache.get("c")).toBeDefined();
    cache.set("huge", entry(65 * MB));
    expect(cache.get("huge")).toBeUndefined();
    expect(cache.get("b")).toBeDefined();
  });

  test("replaces a file's entry and empties on clear", () => {
    const cache = createAudioDetailsCache();
    cache.set("a", entry(40 * MB));
    cache.set("a", entry(40 * MB));
    cache.set("b", entry(20 * MB));
    expect(cache.get("a")).toBeDefined();
    expect(cache.get("b")).toBeDefined();
    cache.clear();
    expect(cache.get("a")).toBeUndefined();
  });
});
