// Build gzip and Brotli copies of scripts and styles once. The API can then serve a smaller
// file the browser accepts without compressing it on each request.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import type { Plugin } from "vite";

const COMPRESSED_EXTENSIONS = [".js", ".mjs", ".css"];
// Skip small assets to avoid spending build time on tiny savings.
const MIN_BYTES = 1024;
// In the build comparison, Brotli quality 10 took about half as long as quality 11
// and produced files within 2% of the size.
const BROTLI_QUALITY = 10;

const gzipAsync = promisify(gzip);
const brotliAsync = promisify(brotliCompress);

/** The compressed copies of one file, each only if it's smaller than the file. */
export async function compressedCopies(
  source: Buffer,
): Promise<{ suffix: string; data: Buffer }[]> {
  if (source.length < MIN_BYTES) return [];
  const [gz, br] = await Promise.all([
    gzipAsync(source, { level: constants.Z_BEST_COMPRESSION }),
    brotliAsync(source, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
        [constants.BROTLI_PARAM_SIZE_HINT]: source.length,
      },
    }),
  ]);
  return [
    { suffix: ".gz", data: gz },
    { suffix: ".br", data: br },
  ].filter((copy) => copy.data.length < source.length);
}

export function compressedCopiesPlugin(): Plugin {
  let outDir = "";
  return {
    name: "nido-compressed-copies",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    writeBundle: {
      // After every other plugin, so the copies match the files as written.
      order: "post",
      sequential: true,
      async handler(_options, bundle) {
        const files = Object.keys(bundle).filter((fileName) =>
          COMPRESSED_EXTENSIONS.includes(path.extname(fileName)),
        );
        await Promise.all(
          files.map(async (fileName) => {
            const filePath = path.join(outDir, fileName);
            const copies = await compressedCopies(await readFile(filePath));
            await Promise.all(copies.map((copy) => writeFile(filePath + copy.suffix, copy.data)));
          }),
        );
      },
    },
  };
}
