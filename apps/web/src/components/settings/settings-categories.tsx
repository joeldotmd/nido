import {
  SETTING_TEXT,
  SORT_ORDER_FIELD_TEXT,
  type NumberSettingKey,
  type SimpleSettingKey,
  type TitledSettingKey,
} from "@nido/core/setting-choices";
import type { IconRoleId } from "@nido/core/icon-roles";
import type { NidoSettings, SettingKey } from "@nido/core/settings-contract";
import type { ComponentType } from "react";
import {
  AboutIntro,
  AgentLogoCredits,
  IconCredits,
  MediaCredits,
  PdfReaderCredits,
} from "./AboutSettings";
import { AddDevice } from "./devices/AddDevice";
import { IconRoleSettings } from "./IconRoleSettings";
import { ResetFolderLayouts, ResetPageLayouts } from "./ResetLayouts";
import { SETTINGS_HELP, SETTINGS_SECTION } from "../nido/row-buttons/row-buttons-text";

export type SettingsCategoryId =
  | "general"
  | "devices"
  | "connected-apps"
  | "appearance"
  | "editor"
  | "files"
  | "explorer"
  | "pages"
  | "chats"
  | "about";
export type SettingsSectionId =
  | "general.sidebarRows"
  | "devices.list"
  | "devices.signOut"
  | "connected-apps.list"
  | "connected-apps.removal"
  | "appearance.theme"
  | "appearance.style"
  | "appearance.surfaces"
  | "appearance.icons"
  | "appearance.notifications"
  | "appearance.maximize"
  | "appearance.layout"
  | "editor.tabs"
  | "editor.contents"
  | "editor.source"
  | "editor.preview"
  | "files.hidden"
  | "files.names"
  | "files.drag"
  | "files.trash"
  | "explorer.sorting"
  | "pages.list"
  | "pages.mode"
  | "pages.names"
  | "chats.conversation"
  | "chats.dictation"
  | "about.credits";

type KeysWithValue<Value> = {
  [Key in SettingKey]: NidoSettings[Key] extends Value ? Key : never;
}[SettingKey];

/** A setting that is on or off. */
export type SwitchSettingKey = Extract<KeysWithValue<boolean>, TitledSettingKey>;

/** A setting that is a list of patterns, such as `files.hide`. */
export type PatternListSettingKey = Extract<KeysWithValue<string[]>, TitledSettingKey>;

/** A setting that is a sort order: `explorer.sortOrder` and `pages.sortOrder`, one row per part. */
export type SortOrderSettingKey = keyof typeof SORT_ORDER_FIELD_TEXT;

/** What a section holds, in page order. Titles of settings come from Core's `SETTING_TEXT`. */
export type SettingsBlock =
  /**
   * A setting with a fixed list of values: one row drawn by `SimpleSetting`, with `NoteAction`
   * beside its note, such as Layout's Reset selections.
   */
  | { kind: "setting"; setting: SimpleSettingKey; NoteAction?: ComponentType }
  /** An on or off setting: one row with a switch, drawn by `SwitchSetting`. */
  | { kind: "switch"; setting: SwitchSettingKey }
  /** A list of patterns to add to and remove from, drawn by `PatternListSetting`. */
  | { kind: "pattern-list"; setting: PatternListSettingKey }
  /** A number with its unit, such as a size limit in MB, drawn by `NumberSetting`. */
  | { kind: "number"; setting: NumberSettingKey }
  /** A sort order: Sort by, Order and (for the Explorer) Folders rows, by `SortOrderSetting`. */
  | { kind: "sort-order"; setting: SortOrderSettingKey }
  /** Preview controls' checklist for each file type, drawn by `PreviewControlsSetting`. */
  | { kind: "preview-controls" }
  /** Opening zoom's list for each file type, with a Custom percent, by `OpeningZoomSetting`. */
  | { kind: "opening-zoom" }
  /** Time in trash's list, with a Custom amount and unit, drawn by `TrashRetentionSetting`. */
  | { kind: "trash-retention" }
  /** One list per panel for reordering views in `LayoutSetting`. */
  | { kind: "panel-layout" }
  /** Style template's cards, each with a picture of its template, by `StyleTemplateSetting`. */
  | { kind: "style-template" }
  /** Transparency's slider, hidden with Solid surfaces, by `GlassTransparencySetting`. */
  | { kind: "glass-transparency" }
  | { kind: "devices" }
  | { kind: "connected-apps" }
  /** DictationSettings shows the state of the Home's speech model. */
  | { kind: "dictation" }
  /**
   * Blocks that belong together, such as one icon pack: its first block (the pack's row) heads
   * the group, and the subsections after it are indented under it.
   */
  | { kind: "group"; blocks: readonly SettingsBlock[] }
  /**
   * A smaller heading with an optional description and content. A collapsible one starts
   * collapsed. Without `Content` or `blocks` it's a placeholder that shows only its description.
   */
  | {
      kind: "subsection";
      heading: string;
      description?: string;
      collapsible?: boolean;
      /** Its content changes settings, such as an overrides list. */
      editsSettings?: true;
      /** Labeled by the subsection's heading. */
      Content?: ComponentType<{ labelledBy: string }>;
      /** Setting rows under the heading, such as one kind of file's settings. */
      blocks?: readonly SettingsBlock[];
    };

/** A section of a category page: a heading with a divider under it, then its blocks. */
export type SettingsSection = {
  id: SettingsSectionId;
  label: string;
  /** Under the heading, and the description of each row that has none of its own. */
  description?: string;
  blocks: readonly SettingsBlock[];
  /** Shown at the right of the heading. */
  Action?: ComponentType;
};

export type SettingsCategory = {
  id: SettingsCategoryId;
  label: string;
  /** Shown before the label in the sidebar; an icon role, so the user can change it. */
  icon: IconRoleId;
  /** Shown above the sections, such as the About page's introduction. */
  Body?: ComponentType;
  /** In page order; the sidebar lists them in the same order. */
  sections: readonly SettingsSection[];
};

export type SettingsGroupId = "workspace" | "content" | "features" | "app" | "help";

/** A labeled group of categories in the sidebar. */
export type SettingsGroup = {
  id: SettingsGroupId;
  label: string;
  categories: readonly SettingsCategory[];
};

// "Icon overrides" is the name inside each icon pack.
const overrides = SETTING_TEXT["appearance.iconOverrides"];

// In the sidebar's order. Only groups that have categories are shown.
export const settingsGroups: readonly SettingsGroup[] = [
  {
    id: "app",
    label: "App",
    categories: [
      {
        id: "general",
        label: "General",
        icon: "ui.settings.general",
        sections: [
          {
            id: "general.sidebarRows",
            label: SETTINGS_SECTION,
            description: SETTINGS_HELP,
            blocks: [
              { kind: "setting", setting: "pages.plusClick" },
              { kind: "setting", setting: "explorer.plusClick" },
              { kind: "setting", setting: "projects.plusClick" },
            ],
          },
        ],
      },
      {
        id: "devices",
        label: "Devices",
        icon: "ui.settings.devices",
        sections: [
          {
            id: "devices.list",
            label: "Signed-in devices",
            Action: AddDevice,
            blocks: [{ kind: "devices" }],
          },
          {
            id: "devices.signOut",
            label: "Automatic sign-out",
            blocks: [{ kind: "setting", setting: "devices.signOutAfter" }],
          },
        ],
      },
      {
        id: "connected-apps",
        label: "Connected apps",
        icon: "ui.settings.connected-apps",
        sections: [
          {
            id: "connected-apps.list",
            label: "Apps with access",
            description:
              "Connected apps can search and read your Nests and repositories. When Allow changes is on for an app, it can also create and edit files.",
            blocks: [{ kind: "connected-apps" }],
          },
          {
            id: "connected-apps.removal",
            label: "Automatic removal",
            blocks: [{ kind: "setting", setting: "connectedApps.removeAfter" }],
          },
        ],
      },
    ],
  },
  {
    id: "workspace",
    label: "Workspace",
    categories: [
      {
        id: "appearance",
        label: "Appearance",
        icon: "ui.settings.appearance",
        sections: [
          {
            id: "appearance.theme",
            label: "Theme",
            blocks: [{ kind: "setting", setting: "appearance.theme" }],
          },
          {
            id: "appearance.style",
            label: "Style",
            blocks: [{ kind: "style-template" }, { kind: "setting", setting: "appearance.size" }],
          },
          {
            id: "appearance.surfaces",
            label: "Surfaces",
            blocks: [
              { kind: "setting", setting: "appearance.surfaceStyle" },
              { kind: "glass-transparency" },
            ],
          },
          {
            id: "appearance.icons",
            label: "Icons",
            blocks: [
              {
                kind: "group",
                blocks: [
                  { kind: "setting", setting: "appearance.fileIconTheme" },
                  { kind: "setting", setting: "appearance.fileIconSize" },
                  {
                    kind: "subsection",
                    heading: overrides.title,
                    description: "File icon overrides are coming later.",
                  },
                ],
              },
              {
                kind: "group",
                blocks: [
                  { kind: "setting", setting: "appearance.interfaceIconTheme" },
                  { kind: "setting", setting: "appearance.interfaceIconSize" },
                  {
                    kind: "subsection",
                    heading: overrides.title,
                    description: overrides.description,
                    collapsible: true,
                    editsSettings: true,
                    Content: IconRoleSettings,
                  },
                ],
              },
            ],
          },
          {
            id: "appearance.notifications",
            label: "Notifications",
            blocks: [{ kind: "setting", setting: "appearance.toastPosition" }],
          },
          // Here until a Layout category exists.
          {
            id: "appearance.maximize",
            label: "Maximize",
            blocks: [{ kind: "setting", setting: "maximize.hide" }],
          },
          // Here until a Layout category exists.
          {
            id: "appearance.layout",
            label: "Layout",
            blocks: [{ kind: "panel-layout" }],
          },
        ],
      },
      {
        id: "editor",
        label: "Editor",
        icon: "ui.settings.editor",
        sections: [
          {
            id: "editor.tabs",
            label: "Tabs",
            blocks: [
              { kind: "switch", setting: "editor.openInNewTab" },
              { kind: "setting", setting: "editor.tabCloseButtons" },
              { kind: "setting", setting: "editor.tabAfterClose" },
              { kind: "setting", setting: "editor.tabSwitchOrder" },
              { kind: "number", setting: "editor.tabLimit" },
            ],
          },
          {
            id: "editor.contents",
            label: "Contents mode",
            blocks: [
              { kind: "setting", setting: "contents.layout", NoteAction: ResetFolderLayouts },
            ],
          },
          {
            id: "editor.source",
            label: "Source mode",
            blocks: [
              { kind: "number", setting: "source.warnAboveMB" },
              { kind: "number", setting: "source.downloadOnlyAboveMB" },
              { kind: "switch", setting: "source.wrapLongLines" },
            ],
          },
          {
            id: "editor.preview",
            label: "Preview mode",
            blocks: [
              {
                kind: "subsection",
                heading: "Controls",
                blocks: [
                  { kind: "setting", setting: "preview.controlsPosition" },
                  { kind: "setting", setting: "preview.controlsLayout" },
                  { kind: "switch", setting: "preview.hideControlsWhenIdle" },
                  { kind: "number", setting: "preview.hideControlsDelay" },
                  { kind: "preview-controls" },
                ],
              },
              {
                kind: "subsection",
                heading: "Display",
                blocks: [
                  { kind: "setting", setting: "preview.background" },
                  { kind: "setting", setting: "preview.edge" },
                  { kind: "opening-zoom" },
                  { kind: "setting", setting: "preview.zoomSteps" },
                  { kind: "setting", setting: "preview.mouseWheel" },
                  { kind: "setting", setting: "preview.mouseDoubleClick" },
                  { kind: "switch", setting: "preview.animateZoom" },
                ],
              },
              {
                kind: "subsection",
                heading: "Images and SVGs",
                blocks: [
                  { kind: "setting", setting: "preview.pixelatedFrom" },
                  { kind: "setting", setting: "preview.transparentImages" },
                ],
              },
              {
                kind: "subsection",
                heading: "HTML",
                blocks: [{ kind: "setting", setting: "preview.htmlScripts" }],
              },
              {
                kind: "subsection",
                heading: "PDFs",
                blocks: [{ kind: "setting", setting: "preview.pdfPageColors" }],
              },
              {
                kind: "subsection",
                heading: "Video and audio",
                blocks: [
                  { kind: "switch", setting: "preview.autoplayVideos" },
                  { kind: "switch", setting: "preview.loop" },
                  { kind: "setting", setting: "preview.audioTimeline" },
                  { kind: "number", setting: "preview.waveformLimitMinutes" },
                  { kind: "setting", setting: "preview.audioArtwork" },
                  { kind: "number", setting: "preview.audioDetailsLimitMB" },
                  { kind: "number", setting: "preview.coverArtLimitMB" },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: "content",
    label: "Content",
    categories: [
      {
        id: "files",
        label: "Files",
        icon: "ui.settings.files",
        sections: [
          {
            id: "files.hidden",
            label: "Hidden files",
            blocks: [
              { kind: "switch", setting: "files.hideDotfiles" },
              { kind: "switch", setting: "files.hideGitIgnored" },
              { kind: "pattern-list", setting: "files.hide" },
            ],
          },
          {
            id: "files.names",
            label: "Names",
            blocks: [{ kind: "setting", setting: "files.duplicateNames" }],
          },
          {
            id: "files.drag",
            label: "Drag and drop",
            blocks: [{ kind: "switch", setting: "files.dragAndDrop" }],
          },
          {
            id: "files.trash",
            label: "Trash",
            blocks: [{ kind: "trash-retention" }],
          },
        ],
      },
    ],
  },
  {
    id: "features",
    label: "Features",
    categories: [
      {
        id: "explorer",
        label: "Explorer",
        icon: "ui.settings.explorer",
        sections: [
          {
            id: "explorer.sorting",
            label: "Sorting",
            blocks: [{ kind: "sort-order", setting: "explorer.sortOrder" }],
          },
        ],
      },
      {
        id: "pages",
        label: "Pages",
        icon: "ui.settings.pages",
        sections: [
          {
            id: "pages.list",
            label: "Pages list",
            blocks: [{ kind: "sort-order", setting: "pages.sortOrder" }],
          },
          {
            id: "pages.mode",
            label: "Page mode",
            blocks: [
              { kind: "number", setting: "pages.warnAboveBlocks" },
              {
                kind: "setting",
                setting: "pages.propertyLayout",
                NoteAction: ResetPageLayouts,
              },
              { kind: "switch", setting: "pages.checkSpelling" },
              { kind: "switch", setting: "editor.tableColumnPadding" },
            ],
          },
          {
            id: "pages.names",
            label: "Folder names",
            blocks: [
              { kind: "setting", setting: "pages.nameSeparator" },
              { kind: "setting", setting: "pages.nameCase" },
            ],
          },
        ],
      },
      {
        id: "chats",
        label: "Chats",
        icon: "ui.settings.chats",
        sections: [
          {
            id: "chats.conversation",
            label: "Conversation",
            blocks: [
              { kind: "switch", setting: "chats.conversation.sentToTop" },
              { kind: "switch", setting: "chats.conversation.followReplies" },
              { kind: "setting", setting: "chats.conversation.activityIndicator" },
              { kind: "setting", setting: "chats.conversation.finishedReplies" },
              { kind: "setting", setting: "chats.conversation.todoListPlacement" },
              { kind: "setting", setting: "chats.conversation.todoListLength" },
            ],
          },
          {
            id: "chats.dictation",
            label: "Dictation",
            description: "Turns speech into text.",
            blocks: [{ kind: "dictation" }],
          },
        ],
      },
    ],
  },
  {
    id: "help",
    label: "Help",
    categories: [
      {
        id: "about",
        label: "About",
        icon: "ui.settings.about",
        Body: AboutIntro,
        sections: [
          {
            id: "about.credits",
            label: "Credits",
            blocks: [
              {
                kind: "subsection",
                heading: "Icons",
                description: "Icon libraries Nido uses.",
                Content: IconCredits,
              },
              {
                kind: "subsection",
                heading: "Agent logos",
                description: "Logos that identify the agents in Chats.",
                Content: AgentLogoCredits,
              },
              {
                kind: "subsection",
                heading: "PDF reader",
                description: "Libraries and fonts Nido uses to show PDFs.",
                Content: PdfReaderCredits,
              },
              {
                kind: "subsection",
                heading: "Video and audio",
                description: "Libraries Nido uses to play video and audio.",
                Content: MediaCredits,
              },
            ],
          },
        ],
      },
    ],
  },
];

export const isSettingsCategoryId = (value: unknown): value is SettingsCategoryId =>
  settingsGroups.some((group) => group.categories.some((category) => category.id === value));

export function settingsCategory(id: SettingsCategoryId): SettingsCategory {
  const category = settingsGroups.flatMap((group) => group.categories).find((c) => c.id === id);
  if (!category) throw new Error(`Unknown settings category: ${id}`);
  return category;
}

function blockHasSettings(block: SettingsBlock): boolean {
  switch (block.kind) {
    case "setting":
    case "switch":
    case "pattern-list":
    case "number":
    case "sort-order":
    case "preview-controls":
    case "opening-zoom":
    case "trash-retention":
    case "panel-layout":
    case "style-template":
    case "glass-transparency":
      return true;
    case "devices":
    case "connected-apps":
    case "dictation":
      return false;
    case "group":
      return block.blocks.some(blockHasSettings);
    case "subsection":
      return block.editsSettings === true || (block.blocks ?? []).some(blockHasSettings);
  }
}

/** Whether a page holds at least one setting: a setting row or a list that changes settings. */
export function pageHasSettings(category: SettingsCategory): boolean {
  return category.sections.some((section) => section.blocks.some(blockHasSettings));
}
