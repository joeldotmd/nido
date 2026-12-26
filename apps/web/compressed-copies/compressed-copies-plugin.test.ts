// @vitest-environment node
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import { compressedCopies } from "./compressed-copies-plugin.ts";

describe("compressedCopies", () => {
  test("gives a gzip and a brotli copy that read back as the file", async () => {
    const source = Buffer.from("export const greeting = 'hello';\n".repeat(200));
    const copies = await compressedCopies(source);
    expect(copies.map((copy) => copy.suffix)).toEqual([".gz", ".br"]);
    expect(gunzipSync(copies[0]!.data)).toEqual(source);
    expect(brotliDecompressSync(copies[1]!.data)).toEqual(source);
    for (const copy of copies) expect(copy.data.length).toBeLessThan(source.length);
  });

  test("gives none for a file under 1 KB", async () => {
    expect(await compressedCopies(Buffer.from("console.log(1);"))).toEqual([]);
  });
});
