import type { FileHandle } from "node:fs/promises";
import type { NidoSettings } from "../settings/settings-keys.js";
import type { TextLimits, TextRead } from "./content-contract.js";
import { openNestFile } from "./file-bytes.js";
import { decodeText } from "./read.js";

const BYTES_PER_MB = 1_048_576;

/** How much of a file over the limits is read to tell it isn't text, before the limits apply. */
const SNIFF_BYTES = 8192;

export function textLimitsFromSettings(
  values: Pick<NidoSettings, "source.warnAboveMB" | "source.downloadOnlyAboveMB">,
): TextLimits {
  return {
    warnAboveBytes: Math.round(values["source.warnAboveMB"] * BYTES_PER_MB),
    downloadOnlyAboveBytes: Math.round(values["source.downloadOnlyAboveMB"] * BYTES_PER_MB),
  };
}

/**
 * Force bypasses only the warning limit. Above that limit, a NUL in the opening bytes flags binary
 * data before size checks. Never load download-only files as text.
 */
export async function readItemText(
  nestRoot: string,
  path: string,
  options: { force?: boolean; limits: TextLimits },
): Promise<TextRead> {
  const { limits } = options;
  const file = await openNestFile(nestRoot, path);
  try {
    const { size } = file;
    if (size > limits.warnAboveBytes && (await startsBinary(file.handle))) {
      return { kind: "binary", size };
    }
    if (size > limits.downloadOnlyAboveBytes) return { kind: "too-large", size, limits };
    if (size > limits.warnAboveBytes && !options.force) return { kind: "large", size, limits };
    const text = decodeText(await file.handle.readFile());
    if (text === null) return { kind: "binary", size };
    return { kind: "text", text, size, revision: file.revision };
  } finally {
    await file.handle.close();
  }
}

/** Whether a file's first bytes hold a zero byte, which no text the Source mode shows has. */
async function startsBinary(handle: FileHandle): Promise<boolean> {
  const buffer = new Uint8Array(SNIFF_BYTES);
  const { bytesRead } = await handle.read(buffer, 0, SNIFF_BYTES, 0);
  return buffer.subarray(0, bytesRead).includes(0);
}
