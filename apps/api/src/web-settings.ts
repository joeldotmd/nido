import {
  audioDetailsLimitsFromSettings,
  hiddenRulesFromSettings,
  htmlScriptsInEffect,
  pageNamingFromSettings,
  type AnswerSettingKey,
  type NidoSettings,
  readSettings,
  textLimitsFromSettings,
  type AudioDetailsLimits,
  type HiddenRules,
  type PageNaming,
  type PageSortOrder,
  type SortOrder,
  type TextLimits,
} from "@nido/core";

/** What the Web app's lists follow: its hidden-file rules and both sort orders. */
export type WebListSettings = {
  hidden: HiddenRules;
  explorerSortOrder: SortOrder;
  pagesSortOrder: PageSortOrder;
};

/**
 * The settings the answers below may follow: only Core's `ANSWER_SETTING_KEYS`, which the Web app
 * watches to reload its answers. Following another key means adding it there.
 */
export type AnswerSettings = Pick<NidoSettings, AnswerSettingKey>;

/** The list settings in `values`, with `showHidden` as the peek. */
export function listSettings(values: AnswerSettings, showHidden: boolean): WebListSettings {
  return {
    hidden: hiddenRulesFromSettings(values, { showHidden }),
    explorerSortOrder: values["explorer.sortOrder"],
    pagesSortOrder: values["pages.sortOrder"],
  };
}

/** The size limits in `values` for a file's text in the Source mode. */
export function textLimits(values: AnswerSettings): TextLimits {
  return textLimitsFromSettings(values);
}

/** The `web` client's list settings, with `showHidden` as the peek. */
export async function readWebListSettings(
  homePath: string,
  showHidden: boolean,
): Promise<WebListSettings> {
  const { values } = await readSettings(homePath, { client: "web" });
  return listSettings(values, showHidden);
}

/** The `web` client's size limits for a file's text in the Source mode. */
export async function readWebTextLimits(homePath: string): Promise<TextLimits> {
  const { values } = await readSettings(homePath, { client: "web" });
  return textLimits(values);
}

/** The limits in `values` for reading an audio file's details and cover. */
export function audioDetailsLimits(values: AnswerSettings): AudioDetailsLimits {
  return audioDetailsLimitsFromSettings(values);
}

/** The time in trash in `values`, for the trash's `expiresAt` times. */
export function trashRetention(values: AnswerSettings): TrashRetention {
  return values["trash.retention"];
}

/** The time in trash in force, for the trash's `expiresAt` times. */
export async function readTrashRetention(homePath: string): Promise<TrashRetention> {
  const { values } = await readSettings(homePath, { client: "web" });
  return trashRetention(values);
}

/** The Duplicate names setting in force, for a move, a restore or an upload that doesn't choose. */
export async function readDuplicateNames(homePath: string): Promise<DuplicateNames> {
  const { values } = await readSettings(homePath, { client: "web" });
  return values["files.duplicateNames"];
}

/** How a new Page's or Project's title becomes its folder's name, from the settings in force. */
export async function readPageNaming(homePath: string): Promise<PageNaming> {
  const { values } = await readSettings(homePath, { client: "web" });
  return pageNamingFromSettings(values);
}

/** The `web` client's limits for reading an audio file's details and cover. */
export async function readWebAudioDetailsLimits(homePath: string): Promise<AudioDetailsLimits> {
  const { values } = await readSettings(homePath, { client: "web" });
  return audioDetailsLimits(values);
}

export type HtmlScripts = NidoSettings["preview.htmlScripts"];

export type TrashRetention = NidoSettings["trash.retention"];

export type DuplicateNames = NidoSettings["files.duplicateNames"];

/**
 * Whether the `web` client runs an HTML file's scripts in Preview mode (Core's
 * `htmlScriptsInEffect`). It isn't an answer setting: the Web app's frame loads the file again
 * itself when the value changes.
 */
export async function readHtmlScripts(homePath: string): Promise<HtmlScripts> {
  return htmlScriptsInEffect(await readSettings(homePath, { client: "web" }));
}

/**
 * The `web` client's `editor.tableColumnPadding`: whether a save lines up a table it edits, or
 * changes only its edited cells. Read at each save.
 */
export async function readWebTableColumnPadding(homePath: string): Promise<boolean> {
  const { values } = await readSettings(homePath, { client: "web" });
  return values["editor.tableColumnPadding"];
}

export type ShowHiddenQuery = {
  /** The peek: also show what the hidden-file rules hide. */
  showHidden?: boolean;
};

/** The `showHidden` query flag, shared by every list route. */
export const showHiddenProperty = { showHidden: { type: "boolean" } } as const;
