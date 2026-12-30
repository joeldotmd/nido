import { describe, expect, test } from "bun:test";
import { imageSize } from "./image-size";

const webp = (chunk: string, data: number[]) =>
  Buffer.concat([
    Buffer.from("RIFF\0\0\0\0WEBP" + chunk + "\0\0\0\0", "latin1"),
    Buffer.from(data),
  ]);

describe("image dimensions", () => {
  test.each([
    [
      "image/png",
      Buffer.from("89504e470d0a1a0a0000000d49484452000002800000 01e0".replace(" ", ""), "hex"),
    ],
    ["image/gif", Buffer.from("4749463839618002e001", "hex")],
    // An APP0 segment, a fill byte, and a Huffman table come before the frame.
    [
      "image/jpeg",
      Buffer.from("ffd8ffe000040000ffffc400040000ffc2001108 01e00280".replace(" ", ""), "hex"),
    ],
    ["image/webp", webp("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, 0x80, 0x02, 0xe0, 0x01])],
    ["image/webp", webp("VP8L", [0x2f, 0x7f, 0xc2, 0x77, 0x00])],
    ["image/webp", webp("VP8X", [0, 0, 0, 0, 0x7f, 0x02, 0x00, 0xdf, 0x01, 0x00])],
  ])("reads 640 by 480 from %s", (mimeType, bytes) => {
    expect(imageSize(bytes)).toEqual({ mimeType, width: 640, height: 480 });
  });

  test("returns null for non-image files and incomplete headers", () => {
    expect(imageSize(Buffer.from(""))).toBeNull();
    expect(imageSize(Buffer.from("not an image"))).toBeNull();
    expect(imageSize(Buffer.from("89504e470d0a1a0a0000", "hex"))).toBeNull();
    expect(imageSize(Buffer.from("ffd8ffe0ffff", "hex"))).toBeNull();
  });
});
