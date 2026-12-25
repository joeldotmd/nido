import {
  audioDetailsLimitsFromSettings,
  ContentInspectError,
  findItemByPath,
  findVideoCaptions,
  inspectContent,
  mediaInfoFor,
  readAudioDetails,
  type DiscoveryEntry,
  type InspectContentOptions,
  type NidoSettings,
} from "@nido/core";
import {
  formatDiscoveryEntryDetails,
  type CliPlatform,
  type MediaDetails,
} from "./content-format.js";
import { cliSettings, warnOnStderr } from "./content-view.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { danger, warning } from "../ui/style.js";

export type ContentInspectCommandDeps = {
  rootPath: string;
  print(line: string): void;
  printError(line: string): void;
  platform?: CliPlatform;
  iconMode?: CliIconMode;
  inspect?: (
    rootPath: string,
    inputPath: string,
    options?: InspectContentOptions,
  ) => Promise<DiscoveryEntry>;
  /** An audio file's details or a video's captions file; nothing for other entries. */
  mediaDetails?: (rootPath: string, entry: DiscoveryEntry) => Promise<MediaDetails>;
  /** A Nido Page's title; null for other entries. */
  title?: (rootPath: string, entry: DiscoveryEntry) => Promise<string | null>;
};

/** A Nido Page's title, as listings give it. Null for anything else, a Markdown file included. */
export async function readPageTitle(
  rootPath: string,
  entry: DiscoveryEntry,
): Promise<string | null> {
  if (!("kind" in entry) || entry.kind !== "page" || entry.representation !== "page-container")
    return null;
  return (await findItemByPath(rootPath, entry.path)).title;
}

/**
 * Reads an audio file's details within the CLI's audio details limits, or finds a video's captions
 * file. `settings` is only read for an audio file.
 */
export async function readMediaDetails(
  rootPath: string,
  entry: DiscoveryEntry,
  settings: () => Promise<NidoSettings>,
): Promise<MediaDetails> {
  if (!("kind" in entry) || entry.kind !== "file") return {};
  const preview = mediaInfoFor(entry.name).preview;
  if (preview === "audio") {
    const limits = audioDetailsLimitsFromSettings(await settings());
    return { audio: (await readAudioDetails(rootPath, entry.path, limits)).details };
  }
  if (preview === "video") return { captions: await findVideoCaptions(rootPath, entry.path) };
  return {};
}

export async function runContentInspectCommand(
  inputPath: string,
  deps: ContentInspectCommandDeps,
): Promise<boolean> {
  try {
    const inspect = deps.inspect ?? inspectContent;
    const node = await inspect(deps.rootPath, inputPath);
    // A page.md that can't be read leaves the heading on the name; the details still show.
    const title = await (deps.title ?? readPageTitle)(deps.rootPath, node).catch(() => null);
    const mediaDetails =
      deps.mediaDetails ??
      ((rootPath, entry) => readMediaDetails(rootPath, entry, () => cliSettings(process.env)));
    // The entry's own details still show when its media can't be read.
    const media = await mediaDetails(deps.rootPath, node).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      deps.printError(
        warning(
          iconValue(getCliIcons(deps.iconMode).warning, `Unable to read media details: ${message}`),
        ),
      );
      return {};
    });

    for (const line of formatDiscoveryEntryDetails(
      node,
      deps.platform,
      deps.iconMode,
      deps.rootPath,
      media,
      title,
    )) {
      deps.print(line);
    }
    return true;
  } catch (error) {
    const message =
      error instanceof ContentInspectError || error instanceof Error
        ? error.message
        : "Unknown content inspection error";
    deps.printError(
      danger(iconValue(getCliIcons(deps.iconMode).warning, `Content inspect failed: ${message}`)),
    );
    return false;
  }
}

export async function contentInspect(
  inputPath: string,
  iconMode: CliIconMode = "auto",
): Promise<void> {
  const success = await runContentInspectCommand(inputPath, {
    rootPath: process.cwd(),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    iconMode,
    mediaDetails: (rootPath, entry) =>
      readMediaDetails(rootPath, entry, () => cliSettings(process.env, warnOnStderr(iconMode))),
  });
  if (!success) {
    process.exitCode = 1;
  }
}
