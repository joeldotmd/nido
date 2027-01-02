import { describe, expect, test } from "bun:test";
import { z } from "zod";
import type { SortOrder } from "../content/content-contract.js";
import { ICON_LIBRARIES, ICON_ROLE_IDS, type IconRoleSource } from "../icons/icon-roles.js";
import { SORT_BY_VALUES, SORT_DIRECTION_VALUES, SORT_FOLDERS_VALUES } from "./setting-choices.js";
import {
  createSettingsJsonSchema,
  defaultSettings,
  IconSourceSchema,
  NidoSettingsSchema,
} from "./settings-keys.js";

// True only when every A is a B and every B is an A, checked at compile time.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

describe("IconSourceSchema", () => {
  test("accepts exactly the registry's icon sources", () => {
    const sameType: Same<z.output<typeof IconSourceSchema>, IconRoleSource> = true;
    expect(sameType).toBe(true);
    for (const library of ICON_LIBRARIES) {
      expect(IconSourceSchema.safeParse({ library, name: "Icon" }).success).toBe(true);
    }
    expect(IconSourceSchema.safeParse({ library: "phosphor", name: "Icon" }).success).toBe(false);
  });
});

describe("createSettingsJsonSchema", () => {
  test("describes every setting and allows $schema", () => {
    const schema = createSettingsJsonSchema();
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(z.record(z.string(), z.unknown()).parse(schema.properties)).sort()).toEqual([
      "$schema",
      "[cli]",
      "[web]",
      "activityBar.order",
      "appearance.fileIconSize",
      "appearance.fileIconTheme",
      "appearance.glassTransparency",
      "appearance.iconOverrides",
      "appearance.interfaceIconSize",
      "appearance.interfaceIconTheme",
      "appearance.size",
      "appearance.styleTemplate",
      "appearance.surfaceStyle",
      "appearance.theme",
      "appearance.toastPosition",
      "chats.conversation.activityIndicator",
      "chats.conversation.finishedReplies",
      "chats.conversation.todoListLength",
      "chats.conversation.todoListPlacement",
      "connectedApps.removeAfter",
      "contents.folderLayouts",
      "contents.layout",
      "devices.signOutAfter",
      "editor.openInNewTab",
      "editor.tabAfterClose",
      "editor.tabCloseButtons",
      "editor.tabLimit",
      "editor.tabSwitchOrder",
      "editor.tableColumnPadding",
      "explorer.plusClick",
      "explorer.sortOrder",
      "files.dragAndDrop",
      "files.duplicateNames",
      "files.hide",
      "files.hideDotfiles",
      "files.hideGitIgnored",
      "layout.views",
      "maximize.hide",
      "pages.checkSpelling",
      "pages.nameCase",
      "pages.nameSeparator",
      "pages.ownPropertyLayouts",
      "pages.plusClick",
      "pages.propertyLayout",
      "pages.sortOrder",
      "pages.warnAboveBlocks",
      "preview.animateZoom",
      "preview.audioArtwork",
      "preview.audioDetailsLimitMB",
      "preview.audioTimeline",
      "preview.autoplayVideos",
      "preview.background",
      "preview.controls",
      "preview.controlsLayout",
      "preview.controlsPosition",
      "preview.coverArtLimitMB",
      "preview.edge",
      "preview.hideControlsDelay",
      "preview.hideControlsWhenIdle",
      "preview.htmlScripts",
      "preview.loop",
      "preview.mouseDoubleClick",
      "preview.mouseWheel",
      "preview.openingZoom",
      "preview.pdfPageColors",
      "preview.pixelatedFrom",
      "preview.transparentImages",
      "preview.waveformLimitMinutes",
      "preview.zoomSteps",
      "projects.plusClick",
      "source.downloadOnlyAboveMB",
      "source.warnAboveMB",
      "source.wrapLongLines",
      "trash.retention",
      "versionHistory.readableByOtherAccounts",
    ]);
    expect(schema.required).toBeUndefined();
  });

  test("lets an older pages.sortOrder keep its Folders part", () => {
    const schema = createSettingsJsonSchema();
    const properties = z.record(z.string(), z.unknown()).parse(schema.properties);
    const pages = z
      .object({ properties: z.record(z.string(), z.unknown()) })
      .parse(properties["pages.sortOrder"]);
    expect(Object.keys(pages.properties).sort()).toEqual(["by", "direction", "folders"]);
  });

  test("client blocks describe only the hidden-file keys", () => {
    const block = z.object({ properties: z.record(z.string(), z.unknown()) });
    const { properties } = z
      .object({ properties: z.object({ "[web]": block, "[cli]": block }) })
      .parse(createSettingsJsonSchema());
    for (const { properties: keys } of [properties["[web]"], properties["[cli]"]]) {
      expect(Object.keys(keys)).toEqual([
        "files.hideDotfiles",
        "files.hideGitIgnored",
        "files.hide",
      ]);
    }
  });

  test("offers all six toast positions, bottom right by default", () => {
    expect(createSettingsJsonSchema()).toMatchObject({
      properties: {
        "appearance.toastPosition": {
          enum: [
            "bottom-right",
            "bottom-center",
            "bottom-left",
            "top-right",
            "top-center",
            "top-left",
          ],
          default: "bottom-right",
        },
      },
    });
  });

  test("shows the morphing mark in a chat's status line by default", () => {
    expect(createSettingsJsonSchema()).toMatchObject({
      properties: {
        "chats.conversation.activityIndicator": {
          enum: ["morphing-mark", "dot"],
          default: "morphing-mark",
        },
      },
    });
  });

  test("defaults Finished replies to answer-only in the settings schema", () => {
    expect(createSettingsJsonSchema()).toMatchObject({
      properties: {
        "chats.conversation.finishedReplies": {
          enum: ["answer-only", "answer-and-notes"],
          default: "answer-only",
        },
      },
    });
  });

  test("makes a page from a row's + by default, in each list", () => {
    const own = { enum: ["page", "folder", "file", "project"], default: "page" };
    expect(createSettingsJsonSchema()).toMatchObject({
      properties: {
        "pages.plusClick": own,
        "explorer.plusClick": own,
        "projects.plusClick": own,
      },
    });
  });

  test("defaults to showing five steps around the current step in the reply", () => {
    expect(createSettingsJsonSchema()).toMatchObject({
      properties: {
        "chats.conversation.todoListPlacement": {
          enum: ["in-reply", "above-message-box", "reply-and-strip"],
          default: "in-reply",
        },
        "chats.conversation.todoListLength": {
          enum: ["around-current", "full", "one-line"],
          default: "around-current",
        },
      },
    });
  });

  test("shows a close button on all tabs by default", () => {
    expect(createSettingsJsonSchema()).toMatchObject({
      properties: {
        "editor.tabCloseButtons": { enum: ["all", "current-and-hover"], default: "all" },
      },
    });
  });

  test("orders tabs by most recent use by default, after a close and for switching", () => {
    const order = { enum: ["most-recent", "row-order"], default: "most-recent" };
    expect(createSettingsJsonSchema()).toMatchObject({
      properties: { "editor.tabAfterClose": order, "editor.tabSwitchOrder": order },
    });
  });

  test("sets no open tab limit by default", () => {
    expect(createSettingsJsonSchema()).toMatchObject({
      properties: { "editor.tabLimit": { type: "integer", minimum: 0, default: 0 } },
    });
  });

  test("offers three things for Maximize to hide, only the other panels by default", () => {
    expect(createSettingsJsonSchema()).toMatchObject({
      properties: {
        "maximize.hide": {
          enum: ["other-panels", "panels-and-tabs", "everything-else"],
          default: "other-panels",
        },
      },
    });
  });

  test("defines both panels in layout.views and marks activityBar.order as deprecated", () => {
    const views = {
      type: "array",
      items: { enum: ["explorer", "pages", "projects", "chats", "details"] },
      uniqueItems: true,
    };
    expect(createSettingsJsonSchema()).toMatchObject({
      properties: {
        "layout.views": {
          properties: { left: views, right: views },
          default: { left: ["explorer", "pages", "projects", "chats"], right: ["details"] },
        },
        "activityBar.order": { type: "array", deprecated: true },
      },
    });
  });

  test("lists the registered icon role IDs", () => {
    expect(createSettingsJsonSchema()).toMatchObject({
      properties: {
        "appearance.iconOverrides": {
          additionalProperties: { propertyNames: { enum: ICON_ROLE_IDS } },
        },
      },
    });
  });
});

test("the sort value lists hold every SortOrder value", () => {
  // Records typed by SortOrder fail to compile when a value is missing.
  const by: Record<SortOrder["by"], true> = {
    name: true,
    modified: true,
    created: true,
    kind: true,
    size: true,
  };
  const direction: Record<SortOrder["direction"], true> = { ascending: true, descending: true };
  const folders: Record<SortOrder["folders"], true> = { first: true, last: true, mixed: true };
  expect(Object.keys(by)).toEqual([...SORT_BY_VALUES]);
  expect(Object.keys(direction)).toEqual([...SORT_DIRECTION_VALUES]);
  expect(Object.keys(folders)).toEqual([...SORT_FOLDERS_VALUES]);
});

test("allows missing views but rejects duplicates within or across panels", () => {
  const schema = NidoSettingsSchema.shape["layout.views"];
  expect(schema.safeParse({ left: ["details", "pages"], right: ["explorer"] }).success).toBe(true);
  expect(schema.safeParse({ left: [], right: [] }).success).toBe(true);
  expect(schema.safeParse({ left: ["pages"], right: ["pages"] }).success).toBe(false);
  expect(schema.safeParse({ left: ["pages", "pages"], right: [] }).success).toBe(false);
  expect(schema.safeParse({ left: ["search"], right: [] }).success).toBe(false);
  expect(schema.safeParse({ left: ["pages"] }).success).toBe(false);
});

test("opens Contents mode as a grid by default, and accepts only grid or list", () => {
  expect(defaultSettings()["contents.layout"]).toBe("grid");
  expect(createSettingsJsonSchema()).toMatchObject({
    properties: { "contents.layout": { enum: ["grid", "list"] } },
  });
});

test("keeps no folder's own layout by default, and keys each by a folder or Nest ID", () => {
  expect(defaultSettings()["contents.folderLayouts"]).toEqual({});
  const schema = NidoSettingsSchema.shape["contents.folderLayouts"];
  const id = "01900000-0000-7000-8000-000000000001";
  expect(schema.safeParse({ [id]: "list" }).success).toBe(true);
  expect(schema.safeParse({ [id]: "table" }).success).toBe(false);
  expect(schema.safeParse({ resources: "list" }).success).toBe(false);
});

test("shows a page's properties in full by default, and keys each page's own layout by its ID", () => {
  expect(defaultSettings()["pages.propertyLayout"]).toBe("full");
  expect(defaultSettings()["pages.ownPropertyLayouts"]).toEqual({});
  const schema = NidoSettingsSchema.shape["pages.ownPropertyLayouts"];
  const id = "01900000-0000-7000-8000-000000000001";
  for (const layout of ["full", "compact", "minimized", "hidden"]) {
    expect(schema.safeParse({ [id]: layout }).success).toBe(true);
  }
  expect(schema.safeParse({ [id]: "grid" }).success).toBe(false);
  expect(schema.safeParse({ "projects/trip": "full" }).success).toBe(false);
});

test("asks before opening a Page of more than 2,000 blocks by default", () => {
  // The owner's choice, from the measurements in apps/web/src/components/nido/page/README.md.
  expect(defaultSettings()["pages.warnAboveBlocks"]).toBe(2_000);
});

test("pads a table's columns after an edit by default", () => {
  expect(defaultSettings()["editor.tableColumnPadding"]).toBe(true);
});

test("checks spelling on Pages by default", () => {
  expect(defaultSettings()["pages.checkSpelling"]).toBe(true);
});

test("draws the interface in Luma by default", () => {
  expect(defaultSettings()["appearance.styleTemplate"]).toBe("luma");
});

test("draws controls at Normal size by default", () => {
  expect(defaultSettings()["appearance.size"]).toBe("normal");
});

test("defaults to Large for interface icons and Medium for file icons", () => {
  expect(defaultSettings()["appearance.interfaceIconSize"]).toBe("large");
  expect(defaultSettings()["appearance.fileIconSize"]).toBe("medium");
});

test("styles floating surfaces as glass by default", () => {
  expect(defaultSettings()["appearance.surfaceStyle"]).toBe("glass");
});

test("reads a saved dark-glass as Inverted glass, which replaced it", () => {
  const schema = NidoSettingsSchema.shape["appearance.surfaceStyle"];
  expect(schema.parse("dark-glass")).toBe("inverted-glass");
  expect(schema.parse("inverted-glass")).toBe("inverted-glass");
  expect(schema.safeParse("clear").success).toBe(false);
  expect(createSettingsJsonSchema()).toMatchObject({
    properties: {
      "appearance.surfaceStyle": { enum: ["glass", "inverted-glass", "solid"], default: "glass" },
    },
  });
});

test("makes glass 15% see-through by default, and takes 0 to 30 in steps of 5", () => {
  expect(defaultSettings()["appearance.glassTransparency"]).toBe(15);
  expect(createSettingsJsonSchema()).toMatchObject({
    properties: {
      "appearance.glassTransparency": { type: "integer", minimum: 0, maximum: 30, multipleOf: 5 },
    },
  });
});

test("opens Preview's controls and zoom with the owner's defaults", () => {
  const settings = defaultSettings();
  expect({
    "preview.controlsPosition": settings["preview.controlsPosition"],
    "preview.controlsLayout": settings["preview.controlsLayout"],
    "preview.hideControlsWhenIdle": settings["preview.hideControlsWhenIdle"],
    "preview.hideControlsDelay": settings["preview.hideControlsDelay"],
    "preview.controls": settings["preview.controls"],
    "preview.openingZoom": settings["preview.openingZoom"],
    "preview.zoomSteps": settings["preview.zoomSteps"],
    "preview.mouseWheel": settings["preview.mouseWheel"],
    "preview.mouseDoubleClick": settings["preview.mouseDoubleClick"],
    "preview.animateZoom": settings["preview.animateZoom"],
    "preview.pixelatedFrom": settings["preview.pixelatedFrom"],
    "preview.pdfPageColors": settings["preview.pdfPageColors"],
    "preview.autoplayVideos": settings["preview.autoplayVideos"],
    "preview.loop": settings["preview.loop"],
    "preview.audioTimeline": settings["preview.audioTimeline"],
    "preview.waveformLimitMinutes": settings["preview.waveformLimitMinutes"],
    "preview.audioArtwork": settings["preview.audioArtwork"],
  }).toEqual({
    "preview.controlsPosition": "bottom-center",
    "preview.controlsLayout": "floating",
    "preview.hideControlsWhenIdle": true,
    "preview.hideControlsDelay": 2,
    "preview.controls": {
      image: ["size"],
      svg: ["size"],
      pdf: ["pages", "search", "thumbnails", "download"],
      video: ["time", "volume", "captions", "zoom-out", "zoom-level", "zoom-in"],
      audio: ["volume"],
    },
    "preview.openingZoom": {
      image: "fit-if-larger",
      svg: "fit",
      pdf: "fit-width-up-to-125",
      video: "fit-if-larger",
    },
    "preview.zoomSteps": "standard",
    "preview.mouseWheel": "pan",
    "preview.mouseDoubleClick": "fit-or-actual-size",
    "preview.animateZoom": true,
    "preview.pixelatedFrom": "from-300",
    "preview.pdfPageColors": "original",
    "preview.autoplayVideos": false,
    "preview.loop": false,
    "preview.audioTimeline": "waveform",
    "preview.waveformLimitMinutes": 20,
    "preview.audioArtwork": "cover-art",
  });
});

test("fills a file type left out of Preview controls or Opening zoom with its default", () => {
  const { shape } = NidoSettingsSchema;
  expect(shape["preview.controls"].parse({ svg: [], pdf: ["search"] })).toEqual({
    image: ["size"],
    svg: [],
    pdf: ["search"],
    video: ["time", "volume", "captions", "zoom-out", "zoom-level", "zoom-in"],
    audio: ["volume"],
  });
  expect(shape["preview.openingZoom"].parse({ image: "actual-size" })).toEqual({
    image: "actual-size",
    svg: "fit",
    pdf: "fit-width-up-to-125",
    video: "fit-if-larger",
  });
  expect(shape["preview.controls"].safeParse({ pdf: ["size"] }).success).toBe(false);
  expect(shape["preview.openingZoom"].safeParse({ pdf: "actual-size" }).success).toBe(false);
  expect(shape["preview.controls"].safeParse({ image: ["zoom-in"] }).success).toBe(false);
  expect(shape["preview.controls"].safeParse({ video: ["size"] }).success).toBe(false);
  expect(shape["preview.controls"].safeParse({ audio: ["captions"] }).success).toBe(false);
  expect(shape["preview.openingZoom"].safeParse({ audio: "fit" }).success).toBe(false);
});

test("takes a custom opening zoom only inside the zoom range", () => {
  const zoom = NidoSettingsSchema.shape["preview.openingZoom"];
  for (const percent of [10, 150, 2000]) {
    expect(zoom.safeParse({ image: percent }).success).toBe(true);
  }
  for (const percent of [9, 2001, "150%"]) {
    expect(zoom.safeParse({ image: percent }).success).toBe(false);
  }
  for (const percent of [25, 500]) {
    expect(zoom.safeParse({ pdf: percent }).success).toBe(true);
  }
  for (const percent of [24, 501]) {
    expect(zoom.safeParse({ pdf: percent }).success).toBe(false);
  }
});

test("asks every time a name is taken by default, and takes only ask, keep-both or replace", () => {
  expect(defaultSettings()["files.duplicateNames"]).toBe("ask");
  const duplicateNames = NidoSettingsSchema.shape["files.duplicateNames"];
  for (const value of ["ask", "keep-both", "replace"]) {
    expect(duplicateNames.safeParse(value).success).toBe(true);
  }
  for (const value of ["merge", "cancel", true, ""]) {
    expect(duplicateNames.safeParse(value).success).toBe(false);
  }
});

test("keeps items in the trash for 30 days by default", () => {
  expect(defaultSettings()["trash.retention"]).toBe("30-days");
});

test("takes a named time in the trash, or a custom whole number of hours to months", () => {
  const retention = NidoSettingsSchema.shape["trash.retention"];
  for (const value of [
    "7-days",
    "30-days",
    "90-days",
    "1-year",
    "never",
    { amount: 1, unit: "hours" },
    { amount: 12, unit: "days" },
    { amount: 3, unit: "weeks" },
    { amount: 999, unit: "months" },
  ]) {
    expect(retention.safeParse(value).success).toBe(true);
  }
  for (const value of [
    { amount: 0, unit: "hours" },
    { amount: 1000, unit: "hours" },
    { amount: 1.5, unit: "hours" },
    { amount: 2, unit: "years" },
    { amount: 2, unit: "days", note: "two" },
    30,
    "2-days",
  ]) {
    expect(retention.safeParse(value).success).toBe(false);
  }
});
