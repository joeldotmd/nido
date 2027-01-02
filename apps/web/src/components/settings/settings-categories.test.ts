import { describe, expect, it } from "vitest";
import { ResetPageLayouts } from "./ResetLayouts";
import {
  pageHasSettings,
  settingsCategory,
  settingsGroups,
  type SettingsBlock,
} from "./settings-categories";

describe("pageHasSettings", () => {
  it("works out from the page list which pages hold settings", () => {
    expect(pageHasSettings(settingsCategory("appearance"))).toBe(true);
    expect(pageHasSettings(settingsCategory("editor"))).toBe(true);
    expect(pageHasSettings(settingsCategory("files"))).toBe(true);
    expect(pageHasSettings(settingsCategory("explorer"))).toBe(true);
    expect(pageHasSettings(settingsCategory("pages"))).toBe(true);
    expect(pageHasSettings(settingsCategory("general"))).toBe(true);
    expect(pageHasSettings(settingsCategory("about"))).toBe(false);
  });

  it("counts a list that changes settings, even without a setting row", () => {
    expect(
      pageHasSettings({
        id: "general",
        label: "General",
        icon: "ui.settings.general",
        sections: [
          {
            id: "appearance.icons",
            label: "Icons",
            blocks: [{ kind: "subsection", heading: "Icon overrides", editsSettings: true }],
          },
        ],
      }),
    ).toBe(true);
  });

  it("counts the setting rows under a subsection's heading", () => {
    const page = (blocks: SettingsBlock[]) =>
      pageHasSettings({
        id: "editor",
        label: "Editor",
        icon: "ui.settings.editor",
        sections: [
          {
            id: "editor.preview",
            label: "Preview mode",
            blocks: [{ kind: "subsection", heading: "HTML", blocks }],
          },
        ],
      });
    expect(page([{ kind: "setting", setting: "preview.htmlScripts" }])).toBe(true);
    expect(page([])).toBe(false);
  });

  it("counts a switch, a pattern list, a number, a sort order, a per-type list, Time in trash or the Style template cards as a setting", () => {
    for (const block of [
      { kind: "switch", setting: "files.hideDotfiles" },
      { kind: "pattern-list", setting: "files.hide" },
      { kind: "number", setting: "pages.warnAboveBlocks" },
      { kind: "sort-order", setting: "explorer.sortOrder" },
      { kind: "preview-controls" },
      { kind: "opening-zoom" },
      { kind: "trash-retention" },
      { kind: "panel-layout" },
      { kind: "style-template" },
    ] as const) {
      expect(
        pageHasSettings({
          id: "files",
          label: "Files",
          icon: "ui.settings.files",
          sections: [{ id: "files.hidden", label: "Hidden files", blocks: [block] }],
        }),
      ).toBe(true);
    }
  });
});

describe("settingsGroups", () => {
  it("lists App, Workspace, Content, Features and Help, in that order, with their categories", () => {
    expect(
      settingsGroups.map((group) => [
        group.label,
        group.categories.map((category) => category.label),
      ]),
    ).toEqual([
      ["App", ["General", "Devices", "Connected apps"]],
      ["Workspace", ["Appearance", "Editor"]],
      ["Content", ["Files"]],
      ["Features", ["Explorer", "Pages", "Chats"]],
      ["Help", ["About"]],
    ]);
  });
});

describe("the Devices category", () => {
  it("lists the signed-in devices, then Automatic sign-out in a section of its own", () => {
    expect(
      settingsCategory("devices").sections.map((section) => [section.label, section.blocks]),
    ).toEqual([
      ["Signed-in devices", [{ kind: "devices" }]],
      ["Automatic sign-out", [{ kind: "setting", setting: "devices.signOutAfter" }]],
    ]);
  });
});

describe("the Connected apps category", () => {
  it("lists the apps, then Automatic removal in a section of its own", () => {
    expect(
      settingsCategory("connected-apps").sections.map((section) => [section.label, section.blocks]),
    ).toEqual([
      ["Apps with access", [{ kind: "connected-apps" }]],
      ["Automatic removal", [{ kind: "setting", setting: "connectedApps.removeAfter" }]],
    ]);
  });
});

describe("the Appearance category", () => {
  it("puts the Style template cards in Style after Theme, then Surface style and Transparency in Surfaces", () => {
    expect(
      settingsCategory("appearance").sections.map((section) => [section.label, section.blocks]),
    ).toEqual([
      ["Theme", [{ kind: "setting", setting: "appearance.theme" }]],
      ["Style", [{ kind: "style-template" }, { kind: "setting", setting: "appearance.size" }]],
      [
        "Surfaces",
        [{ kind: "setting", setting: "appearance.surfaceStyle" }, { kind: "glass-transparency" }],
      ],
      ["Icons", expect.any(Array)],
      ["Notifications", [{ kind: "setting", setting: "appearance.toastPosition" }]],
      ["Maximize", [{ kind: "setting", setting: "maximize.hide" }]],
      ["Layout", [{ kind: "panel-layout" }]],
    ]);
  });
});

describe("the Editor category", () => {
  it("puts Close buttons on tabs, the two tab order settings, then Open tab limit after Open items in new tabs, in Tabs", () => {
    expect(settingsCategory("editor").sections[0]).toMatchObject({
      label: "Tabs",
      blocks: [
        { kind: "switch", setting: "editor.openInNewTab" },
        { kind: "setting", setting: "editor.tabCloseButtons" },
        { kind: "setting", setting: "editor.tabAfterClose" },
        { kind: "setting", setting: "editor.tabSwitchOrder" },
        { kind: "number", setting: "editor.tabLimit" },
      ],
    });
  });

  it("ends with Preview mode, with its controls, display, image, HTML, PDF, and video and audio settings under their own headings", () => {
    expect(settingsCategory("editor").sections.map((section) => section.label)).toEqual([
      "Tabs",
      "Contents mode",
      "Source mode",
      "Preview mode",
    ]);
    expect(settingsCategory("editor").sections.at(-1)?.blocks).toEqual([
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
    ]);
  });
});

describe("the Files category", () => {
  it("puts Duplicate names in a Names section, then Time in trash in a Trash section", () => {
    expect(
      settingsCategory("files").sections.map((section) => [section.label, section.blocks]),
    ).toEqual([
      ["Hidden files", expect.any(Array)],
      ["Names", [{ kind: "setting", setting: "files.duplicateNames" }]],
      ["Drag and drop", [{ kind: "switch", setting: "files.dragAndDrop" }]],
      ["Trash", [{ kind: "trash-retention" }]],
    ]);
  });
});

describe("the Features categories", () => {
  const sections = (id: "explorer" | "pages" | "chats") =>
    settingsCategory(id).sections.map((section) => [section.label, section.blocks]);

  it("puts each sort order, the page limit, spell check, column padding, and folder names in their sections", () => {
    expect(sections("explorer")).toEqual([
      ["Sorting", [{ kind: "sort-order", setting: "explorer.sortOrder" }]],
    ]);
    expect(sections("pages")).toEqual([
      ["Pages list", [{ kind: "sort-order", setting: "pages.sortOrder" }]],
      [
        "Page mode",
        [
          { kind: "number", setting: "pages.warnAboveBlocks" },
          { kind: "setting", setting: "pages.propertyLayout", NoteAction: ResetPageLayouts },
          { kind: "switch", setting: "pages.checkSpelling" },
          { kind: "switch", setting: "editor.tableColumnPadding" },
        ],
      ],
      [
        "Folder names",
        [
          { kind: "setting", setting: "pages.nameSeparator" },
          { kind: "setting", setting: "pages.nameCase" },
        ],
      ],
    ]);
  });
  it("lists Conversation settings and Dictation under Chats", () => {
    expect(sections("chats")).toEqual([
      [
        "Conversation",
        [
          { kind: "switch", setting: "chats.conversation.sentToTop" },
          { kind: "switch", setting: "chats.conversation.followReplies" },
          { kind: "setting", setting: "chats.conversation.activityIndicator" },
          { kind: "setting", setting: "chats.conversation.finishedReplies" },
          { kind: "setting", setting: "chats.conversation.todoListPlacement" },
          { kind: "setting", setting: "chats.conversation.todoListLength" },
        ],
      ],
      ["Dictation", [{ kind: "dictation" }]],
    ]);
  });
});
