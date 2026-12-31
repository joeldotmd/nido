/** Turning a Nest's version history on or off, in its `nest.json`. */
import { join } from "node:path";
import { applyEdits, modify } from "jsonc-parser";
import { isPermissionError } from "../filesystem/file-errors.js";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import {
  ReplaceFileError,
  replaceFileText,
  type ReplaceFileSystem,
} from "../filesystem/replace-file.js";
import { isPlainObject } from "../settings/settings-evaluate.js";
import { detectFormatting, modifyKeepingSiblings } from "../settings/settings-text-edit.js";
import { NestMetadataSchema } from "../setup/execution/metadata.js";
import { HISTORY_OFF_MODE, HISTORY_ON_MODE } from "./version-history-settings.js";

export type NestSettingsErrorCode =
  /** `nest.json` or its `versionHistory` isn't what it should be. */
  | "invalid"
  /** This account may not change the file. */
  | "denied"
  /** Other programs kept changing the file. */
  | "busy";

/** `nest.json` couldn't be changed. It's still as it was. */
export class NestSettingsError extends Error {
  constructor(readonly code: NestSettingsErrorCode) {
    super(code);
    this.name = "NestSettingsError";
  }
}

const ATTEMPTS = 3;

/** Changes only `mode`. Everything else in the file stays as written, unknown keys included. */
export async function turnNestHistory(
  nestRoot: string,
  to: "on" | "off",
  fs: ReplaceFileSystem & Pick<typeof nodeFileSystem, "readBytes"> = nodeFileSystem,
): Promise<void> {
  const path = join(nestRoot, ".nido", "nest.json");
  for (let attempt = 1; ; attempt += 1) {
    try {
      if ((await fs.describe(path))?.kind !== "file") throw new NestSettingsError("invalid");
      const read = await fs.readBytes(path);
      const text = decode(read);
      const next = withMode(text, to === "on" ? HISTORY_ON_MODE : HISTORY_OFF_MODE);
      // Its lock and its check keep a change that another program makes in between.
      if (next !== text) await replaceFileText(fs, path, next, read);
      return;
    } catch (error) {
      if (error instanceof ReplaceFileError) {
        if (error.code === "changed" && attempt < ATTEMPTS) continue;
        const codes = { changed: "busy", "read-only": "denied", "not-a-file": "invalid" } as const;
        throw new NestSettingsError(codes[error.code]);
      }
      if (isPermissionError(error)) throw new NestSettingsError("denied");
      throw error;
    }
  }
}

/** Refuses other encodings, because writing the file back would lose their letters. */
function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new NestSettingsError("invalid");
  }
}

function withMode(text: string, mode: string): string {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new NestSettingsError("invalid");
  }
  const metadata = NestMetadataSchema.safeParse(value).data;
  const history = metadata?.versionHistory;
  if (!metadata || (history !== undefined && !isPlainObject(history))) {
    throw new NestSettingsError("invalid");
  }
  const formattingOptions = detectFormatting(text);
  const path = ["versionHistory", "mode"];
  if (history && Object.keys(history).length === 0) {
    // It has no neighbors to keep, and only this lays out its braces around the new entry.
    return applyEdits(text, modify(text, path, mode, { formattingOptions }));
  }
  return modifyKeepingSiblings(text, path, mode, formattingOptions);
}
