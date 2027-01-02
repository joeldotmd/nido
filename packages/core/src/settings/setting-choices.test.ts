import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  completePanelLayout,
  CUSTOM_RETENTION_TEXT,
  CUSTOM_ZOOM_TEXT,
  customRetentionProblem,
  customZoomProblem,
  defaultPanelLayout,
  movePanelView,
  OPENING_ZOOM_BY_TYPE,
  OPENING_ZOOM_TYPES,
  OPENING_ZOOM_CHOICES,
  PDF_OPENING_ZOOM_CHOICES,
  PREVIEW_CONTROL_TYPE_LABELS,
  PREVIEW_CONTROL_TYPES,
  PREVIEW_CONTROLS_CHECKLISTS,
  SETTING_CHOICES,
  SETTING_TEXT,
  STYLE_TEMPLATE_BASED_ON,
  SETTING_NUMBER_LIMITS,
  SETTING_UNITS,
  SORT_BY_VALUES,
  SORT_ORDER_CHOICES,
  SORT_ORDER_FIELD_TEXT,
  sortDirectionChoices,
  hidePatternProblem,
  htmlScriptsInEffect,
  isSimpleSettingKey,
  numberSettingProblem,
  sourceLimitMessage,
  sourceLimitProblem,
  TRASH_RETENTION_AS_CUSTOM,
  TRASH_RETENTION_CHOICES,
  TRASH_RETENTION_UNIT_CHOICES,
  TRASH_RETENTION_VALUES,
  trashRetentionMs,
  trashRetentionText,
  type TitledSettingKey,
  type SettingText,
} from "./setting-choices.js";
import {
  createSettingsJsonSchema,
  isSettingKey,
  NidoSettingsSchema,
  type SettingKey,
} from "./settings-keys.js";

// True only when every A is a B and every B is an A, checked at compile time.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

describe("setting choices", () => {
  test("each key is a setting whose allowed values are its choices, in order", () => {
    const schema = createSettingsJsonSchema();
    for (const [key, choices] of Object.entries(SETTING_CHOICES)) {
      expect(isSettingKey(key)).toBe(true);
      const values: string[] = choices.map((choice) => choice.value);
      expect(schema).toMatchObject({ properties: { [key]: { enum: values } } });
      for (const choice of choices) expect(choice.label).not.toBe("");
    }
  });

  // Only the three menus in "New items" use the section description instead of their own.
  const UNDER_A_DESCRIBED_HEADING = ["pages.plusClick", "explorer.plusClick", "projects.plusClick"];

  test("gives every simple setting, and icon overrides, a title and a description", () => {
    for (const key of [...Object.keys(SETTING_CHOICES), "appearance.iconOverrides"]) {
      expect(isSettingKey(key)).toBe(true);
      expect(SETTING_TEXT).toHaveProperty([key, "title"]);
      if (!UNDER_A_DESCRIBED_HEADING.includes(key)) {
        expect(SETTING_TEXT).toHaveProperty([key, "description"]);
      }
    }
  });

  test("titles every setting, by its setting key", () => {
    const titledKeysAreSettings: Same<TitledSettingKey, SettingKey> = true;
    expect(titledKeysAreSettings).toBe(true);
    for (const [key, text] of Object.entries<SettingText>(SETTING_TEXT)) {
      expect(isSettingKey(key)).toBe(true);
      expect(text.title).not.toBe("");
      if (!UNDER_A_DESCRIBED_HEADING.includes(key)) expect(text.description).toBeTruthy();
    }
  });

  test("uses the Settings window's titles for files, sorting and the size limits", () => {
    expect({
      "files.hideDotfiles": SETTING_TEXT["files.hideDotfiles"].title,
      "files.hideGitIgnored": SETTING_TEXT["files.hideGitIgnored"].title,
      "files.hide": SETTING_TEXT["files.hide"].title,
      "source.warnAboveMB": SETTING_TEXT["source.warnAboveMB"].title,
      "source.downloadOnlyAboveMB": SETTING_TEXT["source.downloadOnlyAboveMB"].title,
      "pages.warnAboveBlocks": SETTING_TEXT["pages.warnAboveBlocks"].title,
      "preview.audioDetailsLimitMB": SETTING_TEXT["preview.audioDetailsLimitMB"].title,
      "preview.coverArtLimitMB": SETTING_TEXT["preview.coverArtLimitMB"].title,
      "explorer.sortOrder": SETTING_TEXT["explorer.sortOrder"].title,
      "pages.sortOrder": SETTING_TEXT["pages.sortOrder"].title,
    }).toEqual({
      "files.hideDotfiles": "Hide dotfiles",
      "files.hideGitIgnored": "Hide Git-ignored files",
      "files.hide": "Other hidden files",
      "source.warnAboveMB": "Warning limit",
      "source.downloadOnlyAboveMB": "Download-only limit",
      "pages.warnAboveBlocks": "Warning limit",
      "preview.audioDetailsLimitMB": "Audio details limit",
      "preview.coverArtLimitMB": "Cover art limit",
      "explorer.sortOrder": "Sort order",
      "pages.sortOrder": "Sort order",
    });
  });

  test("words every setting's text as the Interface Text rules say", () => {
    expect(SETTING_TEXT["files.hideDotfiles"].description).toBe(
      "Hide files and folders whose names start with a dot.",
    );
    expect(SETTING_TEXT["files.hideGitIgnored"].description).toBe(
      "Hide files and folders that Git ignores.",
    );
    expect(SETTING_TEXT["files.hide"].description).toBe(
      "Hide files and folders that match these patterns.",
    );
    expect(SETTING_TEXT["source.warnAboveMB"].description).toBe(
      "Ask before opening a file larger than this in Source mode.",
    );
    expect(SETTING_TEXT["source.downloadOnlyAboveMB"].description).toBe(
      "Don't open files larger than this in Source mode.",
    );
    expect(SETTING_TEXT["source.wrapLongLines"]).toEqual({
      title: "Wrap long lines",
      description: "Wrap lines that are wider than the view. Off: scroll sideways.",
    });
    expect(SETTING_TEXT["pages.warnAboveBlocks"].description).toBe(
      "Ask before opening a page with more blocks than this.",
    );
    expect(SETTING_TEXT["pages.checkSpelling"]).toEqual({
      title: "Check spelling",
      description: "Underline misspelled words while editing.",
    });
    expect(SETTING_TEXT["preview.audioDetailsLimitMB"].description).toBe(
      "How much of an audio file is read for its title, artist, and cover.",
    );
    expect(SETTING_TEXT["preview.coverArtLimitMB"].description).toBe(
      "The largest size an audio file's cover art image can be for displaying it above the audio timeline.",
    );
    expect(SETTING_TEXT["explorer.sortOrder"].description).toBe(
      "How files and folders are ordered in the Explorer and in Contents mode.",
    );
    expect(SETTING_TEXT["pages.sortOrder"].description).toBe(
      "How pages are ordered in the pages list.",
    );
    for (const { title, description } of Object.values<SettingText>(SETTING_TEXT)) {
      expect(title).not.toMatch(/[.?!:]$/);
      if (description !== undefined) expect(description).toEndWith(".");
      expect(description).not.toStartWith("This setting");
    }
  });

  test("names the sort order's parts and labels the Order choices after Sort by", () => {
    const titles = (key: keyof typeof SORT_ORDER_FIELD_TEXT) =>
      Object.entries(SORT_ORDER_FIELD_TEXT[key]).map(([field, text]) => [field, text.title]);
    expect(titles("explorer.sortOrder")).toEqual([
      ["by", "Sort by"],
      ["direction", "Order"],
      ["folders", "Folders"],
    ]);
    // The Pages list has no Folders part.
    expect(titles("pages.sortOrder")).toEqual([
      ["by", "Sort by"],
      ["direction", "Order"],
    ]);
    for (const text of Object.values(SORT_ORDER_FIELD_TEXT).flatMap(Object.values)) {
      expect(text.title).not.toMatch(/[.?!:]$/);
      expect(text.description).toEndWith(".");
    }
    expect(SORT_ORDER_CHOICES.by.map((choice) => choice.label)).toEqual([
      "Name",
      "Date modified",
      "Date created",
      "Kind",
      "Size",
    ]);
    expect(SORT_ORDER_CHOICES.folders).toEqual([
      { value: "first", label: "First" },
      { value: "last", label: "Last" },
      { value: "mixed", label: "Mixed with files" },
    ]);
    const labels = (by: (typeof SORT_BY_VALUES)[number]) =>
      sortDirectionChoices(by).map((choice) => [choice.value, choice.label]);
    for (const by of ["name", "kind"] as const)
      expect(labels(by)).toEqual([
        ["ascending", "A to Z"],
        ["descending", "Z to A"],
      ]);
    for (const by of ["modified", "created"] as const)
      expect(labels(by)).toEqual([
        ["descending", "Newest first"],
        ["ascending", "Oldest first"],
      ]);
    expect(labels("size")).toEqual([
      ["ascending", "Smallest first"],
      ["descending", "Largest first"],
    ]);
  });

  test("gives units to number settings only", () => {
    const schema = createSettingsJsonSchema();
    for (const key of Object.keys(SETTING_UNITS)) {
      expect(schema).toMatchObject({
        properties: { [key]: { type: expect.stringMatching(/^(number|integer)$/) } },
      });
    }
  });

  test("gives each number setting the schema's limits", () => {
    const schema = createSettingsJsonSchema();
    expect(Object.keys(SETTING_NUMBER_LIMITS)).toEqual(Object.keys(SETTING_UNITS));
    for (const [key, { min, minAllowed, integer }] of Object.entries(SETTING_NUMBER_LIMITS)) {
      expect(schema).toMatchObject({
        properties: {
          [key]: {
            type: integer ? "integer" : "number",
            [minAllowed ? "minimum" : "exclusiveMinimum"]: min,
          },
        },
      });
      expect(schema).not.toHaveProperty([
        "properties",
        key,
        minAllowed ? "exclusiveMinimum" : "minimum",
      ]);
    }
  });

  test("titles the Contents layout Layout, with Grid and List as its choices and a note", () => {
    expect(SETTING_TEXT["contents.layout"]).toEqual({
      title: "Layout",
      description: "Show files and folders in Contents mode as a grid or a list.",
      note: "Changing the default layout won't affect layouts you chose for individual folders.",
    });
    expect(SETTING_CHOICES["contents.layout"]).toEqual([
      { value: "grid", label: "Grid" },
      { value: "list", label: "List" },
    ]);
  });

  test("titles a page's properties Property layout, with its four layouts as choices", () => {
    expect(SETTING_TEXT["pages.propertyLayout"]).toEqual({
      title: "Property layout",
      description: "Choose how properties appear below the page title.",
      note: "Changing the default layout won't affect layouts you chose for individual pages.",
    });
    expect(SETTING_CHOICES["pages.propertyLayout"]).toEqual([
      { value: "full", label: "Full" },
      { value: "compact", label: "Compact" },
      { value: "minimized", label: "Minimized" },
      { value: "hidden", label: "Hidden" },
    ]);
  });

  test("titles the theme setting Color theme", () => {
    expect(SETTING_TEXT["appearance.theme"]).toEqual({
      title: "Color theme",
      description: "Light or dark colors for everything in Nido.",
    });
  });

  test("offers Light, Dark, and System for Color theme", () => {
    expect(SETTING_CHOICES["appearance.theme"]).toEqual([
      { value: "nido-light", label: "Light" },
      { value: "nido-dark", label: "Dark" },
      { value: "system", label: "System" },
    ]);
  });

  test("titles the toast position setting Notification position, with its six choices", () => {
    expect(SETTING_TEXT["appearance.toastPosition"]).toEqual({
      title: "Notification position",
      description: "Choose where notifications appear on the screen.",
    });
    expect(SETTING_CHOICES["appearance.toastPosition"].map(({ label }) => label)).toEqual([
      "Bottom right",
      "Bottom center",
      "Bottom left",
      "Top right",
      "Top center",
      "Top left",
    ]);
  });

  test("words the close buttons setting as the owner wrote it", () => {
    expect(SETTING_TEXT["editor.tabCloseButtons"]).toEqual({
      title: "Close buttons on tabs",
      description: "Which tabs show a close button.",
    });
    expect(SETTING_CHOICES["editor.tabCloseButtons"]).toEqual([
      { value: "all", label: "All tabs" },
      { value: "current-and-hover", label: "Current tab and hover" },
    ]);
  });

  test("words the two tab order settings as the owner wrote them", () => {
    expect(SETTING_TEXT["editor.tabAfterClose"]).toEqual({
      title: "Tab shown after closing",
      description: "Tab that shows after you close the current one.",
    });
    expect(SETTING_TEXT["editor.tabSwitchOrder"]).toEqual({
      title: "Tab switching order",
      description: "Order the keyboard moves through tabs.",
    });
    for (const key of ["editor.tabAfterClose", "editor.tabSwitchOrder"] as const) {
      expect(SETTING_CHOICES[key]).toEqual([
        { value: "most-recent", label: "Most recent" },
        { value: "row-order", label: "Row order" },
      ]);
    }
  });

  test("words the open tab limit as the owner wrote it, counted in tabs", () => {
    expect(SETTING_TEXT["editor.tabLimit"]).toEqual({
      title: "Open tab limit",
      description: "Maximum number of tabs that can be open at once.",
      note: "0 means no limit.",
    });
    expect(SETTING_UNITS["editor.tabLimit"]).toBe("tabs");
    expect(numberSettingProblem("editor.tabLimit", 0)).toBeNull();
    expect(numberSettingProblem("editor.tabLimit", -1)).toBe("must be 0 or more");
    expect(numberSettingProblem("editor.tabLimit", 2.5)).toBe("must be a whole number");
  });

  test("words the column padding setting as the owner wrote it", () => {
    expect(SETTING_TEXT["editor.tableColumnPadding"]).toEqual({
      title: "Column padding",
      description: "Automatically manage spaces in columns when making table edits.",
    });
  });

  test("lists Morphing mark before Dot in the Activity indicator setting", () => {
    expect(SETTING_TEXT["chats.conversation.activityIndicator"]).toEqual({
      title: "Activity indicator",
      description: "Choose how agent activity is displayed.",
    });
    expect(SETTING_CHOICES["chats.conversation.activityIndicator"]).toEqual([
      { value: "morphing-mark", label: "Morphing mark" },
      { value: "dot", label: "Dot" },
    ]);
  });

  test("lists Answer only before Answer and notes in Finished replies", () => {
    expect(SETTING_TEXT["chats.conversation.finishedReplies"]).toEqual({
      title: "Finished replies",
      description: "Choose which sections stay expanded after an agent finishes.",
    });
    expect(SETTING_CHOICES["chats.conversation.finishedReplies"]).toEqual([
      { value: "answer-only", label: "Answer only" },
      { value: "answer-and-notes", label: "Answer and notes" },
    ]);
  });

  test("lists the to-do placement and length choices with their defaults first", () => {
    expect(SETTING_TEXT["chats.conversation.todoListPlacement"]).toEqual({
      title: "To-do list placement",
      description: "Where the agent's to-do list shows while it works.",
    });
    expect(SETTING_CHOICES["chats.conversation.todoListPlacement"]).toEqual([
      { value: "in-reply", label: "In the reply" },
      { value: "above-message-box", label: "Above the message box" },
      { value: "reply-and-strip", label: "In the reply, with a strip above the message box" },
    ]);
    expect(SETTING_TEXT["chats.conversation.todoListLength"]).toEqual({
      title: "To-do list length",
      description: "How much of a long to-do list shows.",
    });
    expect(SETTING_CHOICES["chats.conversation.todoListLength"]).toEqual([
      { value: "around-current", label: "5 steps around the current one" },
      { value: "full", label: "Full list" },
      { value: "one-line", label: "One line" },
    ]);
  });

  test("words the Maximize setting as the owner wrote it", () => {
    expect(SETTING_TEXT["maximize.hide"]).toEqual({
      title: "Elements to hide when maximizing",
      description: "Which interface elements get hidden when a panel gets maximized.",
    });
    expect(SETTING_CHOICES["maximize.hide"]).toEqual([
      { value: "other-panels", label: "Other panels" },
      { value: "panels-and-tabs", label: "Other panels and tabs" },
      { value: "everything-else", label: "Everything else" },
    ]);
  });

  test("words Preview mode's display settings, with their choices in order", () => {
    const text = (key: "preview.background" | "preview.edge" | "preview.transparentImages") => ({
      ...SETTING_TEXT[key],
      choices: SETTING_CHOICES[key].map(({ label }) => label),
    });
    expect(text("preview.background")).toEqual({
      title: "Preview background",
      description: "Color behind the file.",
      choices: ["Page", "Subtle", "Dark"],
    });
    expect(text("preview.edge")).toEqual({
      title: "Preview edge",
      description: "Edge drawn around images, SVGs, and videos.",
      choices: ["Shadow", "Border", "None"],
    });
    expect(text("preview.transparentImages")).toEqual({
      title: "Transparent images",
      description: "Background behind transparent images.",
      choices: [
        "Checkerboard",
        "Light checkerboard",
        "Dark checkerboard",
        "White",
        "Gray",
        "Black",
        "None",
      ],
    });
  });

  test("words Preview mode's controls and zoom settings as the owner approved, in order", () => {
    const text = (key: keyof typeof SETTING_CHOICES) => ({
      ...SETTING_TEXT[key],
      choices: SETTING_CHOICES[key].map(({ label }) => label),
    });
    expect(text("preview.controlsPosition")).toEqual({
      title: "Preview controls position",
      description: "Where the zoom, playback, and page controls appear.",
      choices: [
        "Bottom right",
        "Bottom center",
        "Bottom left",
        "Top right",
        "Top center",
        "Top left",
      ],
    });
    expect(text("preview.controlsLayout")).toEqual({
      title: "Preview controls layout",
      description:
        "Float preview controls over the file, dock them in a bar, or place them over the bottom of a video.",
      choices: ["Floating", "Docked", "Over video"],
    });
    expect(SETTING_TEXT["preview.hideControlsWhenIdle"]).toEqual({
      title: "Hide preview controls when idle",
      description: "Hide preview controls after a delay with no pointer, key, or touch input.",
    });
    expect(SETTING_TEXT["preview.hideControlsDelay"]).toEqual({
      title: "Hide delay",
      description: "Time without input before preview controls hide.",
    });
    expect(SETTING_UNITS["preview.hideControlsDelay"]).toBe("seconds");
    expect(SETTING_TEXT["preview.controls"]).toEqual({
      title: "Preview controls",
      description: "Buttons shown in preview controls for each file type.",
      note: "Hidden buttons stay in More controls.",
    });
    for (const type of ["image", "svg"] as const) {
      expect(PREVIEW_CONTROLS_CHECKLISTS[type]).toEqual({
        required: ["Zoom out", "Zoom level", "Zoom in"],
        optional: [{ value: "size", label: "Dimensions and size" }],
      });
    }
    expect(PREVIEW_CONTROLS_CHECKLISTS.pdf).toEqual({
      required: ["Page number", "Zoom out", "Zoom level", "Zoom in"],
      optional: [
        { value: "pages", label: "Previous and next page" },
        { value: "search", label: "Search" },
        { value: "thumbnails", label: "Thumbnails" },
        { value: "download", label: "Download" },
      ],
    });
    expect({
      required: PREVIEW_CONTROLS_CHECKLISTS.video.required,
      optional: PREVIEW_CONTROLS_CHECKLISTS.video.optional.map(({ label }) => label),
    }).toEqual({
      required: ["Play and pause", "Timeline", "Full screen"],
      optional: [
        "Time",
        "Volume",
        "Captions",
        "Zoom out",
        "Zoom level",
        "Zoom in",
        "Playback speed",
        "Picture in picture",
        "Loop",
      ],
    });
    expect(PREVIEW_CONTROLS_CHECKLISTS.audio).toEqual({
      required: ["Play and pause", "Timeline", "Time"],
      optional: [
        { value: "volume", label: "Volume" },
        { value: "speed", label: "Playback speed" },
        { value: "loop", label: "Loop" },
      ],
    });
    expect(PREVIEW_CONTROL_TYPES.map((type) => PREVIEW_CONTROL_TYPE_LABELS[type])).toEqual([
      "Images",
      "SVGs",
      "PDFs",
      "Videos",
      "Audio files",
    ]);
    expect(OPENING_ZOOM_TYPES.map((type) => PREVIEW_CONTROL_TYPE_LABELS[type])).toEqual([
      "Images",
      "SVGs",
      "PDFs",
      "Videos",
    ]);
    expect(SETTING_TEXT["preview.openingZoom"]).toEqual({
      title: "Opening zoom",
      description: "Zoom level when a file opens.",
    });
    expect(OPENING_ZOOM_CHOICES.map(({ label }) => label)).toEqual([
      "Fit if larger",
      "Fit",
      "Fit width",
      "Actual size",
      "Custom",
    ]);
    expect(PDF_OPENING_ZOOM_CHOICES.map(({ label }) => label)).toEqual([
      "Fit width, up to 125%",
      "Fit page",
      "Fit width",
      "Custom",
    ]);
    expect(CUSTOM_ZOOM_TEXT).toEqual({ label: "Custom zoom", unit: "%" });
    expect(text("preview.zoomSteps")).toEqual({
      title: "Zoom steps",
      description: "Size of each zoom step from the buttons and keys.",
      choices: ["Standard", "Fine", "Double"],
    });
    expect(text("preview.mouseWheel")).toEqual({
      title: "Mouse wheel",
      description: "What the mouse wheel does over a file.",
      choices: ["Pan", "Zoom"],
    });
    expect(text("preview.mouseDoubleClick")).toEqual({
      title: "Mouse double-click",
      description: "What a double-click does on a file.",
      choices: ["Fit or 100%", "Zoom in", "Nothing"],
    });
    expect(SETTING_TEXT["preview.animateZoom"]).toEqual({
      title: "Animate zoom",
      description: "Animate zooming in and out.",
    });
    expect(text("preview.pixelatedFrom")).toEqual({
      title: "Show pixels when zoomed in",
      description: "Zoom level at which image pixels show as sharp squares.",
      choices: ["From 200%", "From 300%", "From 400%", "Never"],
    });
    expect(text("preview.pdfPageColors")).toEqual({
      title: "PDF pages in dark themes",
      description: "How PDF pages look when a dark theme is on.",
      choices: ["Original colors", "Dark pages"],
    });
    expect(SETTING_TEXT["preview.autoplayVideos"]).toEqual({
      title: "Autoplay videos",
      description: "Start videos muted when they open.",
    });
    expect(SETTING_TEXT["preview.loop"]).toEqual({
      title: "Loop video and audio",
      description: "Play again from the start when playback ends.",
    });
    expect(text("preview.audioTimeline")).toEqual({
      title: "Audio timeline",
      description: "How the timeline looks in the audio controls.",
      choices: ["Waveform", "Progress bar"],
    });
    expect(SETTING_TEXT["preview.waveformLimitMinutes"]).toEqual({
      title: "Waveform limit",
      description: "The longest time an audio file can be for showing a waveform timeline.",
    });
    expect(SETTING_UNITS["preview.waveformLimitMinutes"]).toBe("minutes");
    expect(text("preview.audioArtwork")).toEqual({
      title: "Audio artwork",
      description: "What shows above the audio timeline.",
      choices: ["Cover art", "Icon and name", "Nothing"],
    });
  });

  test("gives the opening zoom the schema's values and zoom range", () => {
    const schema = createSettingsJsonSchema();
    for (const type of OPENING_ZOOM_TYPES) {
      const { choices, limits } = OPENING_ZOOM_BY_TYPE[type];
      const custom = { type: "number", minimum: limits.min, maximum: limits.max };
      const modes = choices.flatMap(({ value }) => (value === "custom" ? [] : [value]));
      expect(schema).toMatchObject({
        properties: {
          "preview.openingZoom": {
            properties: { [type]: { anyOf: [{ enum: modes }, custom] } },
          },
        },
      });
    }
  });

  test("words Surface style as the owner approved", () => {
    expect({
      ...SETTING_TEXT["appearance.surfaceStyle"],
      choices: SETTING_CHOICES["appearance.surfaceStyle"],
    }).toEqual({
      title: "Surface style",
      description:
        "Choose a see-through or solid background for menus, floating buttons, and the message box.",
      choices: [
        { value: "glass", label: "Glass" },
        {
          value: "inverted-glass",
          label: "Inverted glass",
          description: "Dark in light mode, light in dark mode.",
        },
        { value: "solid", label: "Solid" },
      ],
    });
  });

  test("words Transparency as the owner approved", () => {
    expect(SETTING_TEXT["appearance.glassTransparency"]).toEqual({
      title: "Transparency",
      description: "Choose how much shows through menus, floating buttons, and the message box.",
    });
  });

  test("words Size as the owner approved", () => {
    expect({
      ...SETTING_TEXT["appearance.size"],
      choices: SETTING_CHOICES["appearance.size"].map(({ label }) => label),
    }).toEqual({
      title: "Size",
      description: "How much room buttons, fields, and rows take.",
      choices: ["Small", "Normal", "Large"],
    });
  });

  test("words Style template as proposed for approval", () => {
    expect({
      ...SETTING_TEXT["appearance.styleTemplate"],
      choices: SETTING_CHOICES["appearance.styleTemplate"].map(({ value, label }) => [
        label,
        STYLE_TEMPLATE_BASED_ON[value],
      ]),
    }).toEqual({
      title: "Style template",
      description: "Shape, size, and spacing of Nido's interface.",
      choices: [
        ["Soft", "Based on shadcn's Luma"],
        ["Compact", "Based on shadcn's Rhea"],
        ["Clean", "Based on shadcn's Vega"],
        ["Trim", "Based on shadcn's Nova"],
        ["Outlined", "Based on shadcn's Maia"],
        ["Dense", "Based on shadcn's Mira"],
        ["Sharp", "Based on shadcn's Lyra"],
      ],
    });
  });

  test("names the simple settings only", () => {
    expect(isSimpleSettingKey("appearance.theme")).toBe(true);
    expect(isSimpleSettingKey("appearance.iconOverrides")).toBe(false);
    expect(isSimpleSettingKey("toString")).toBe(false);
  });

  // The Web bundles this module, so it must stay plain data.
  test("imports nothing", () => {
    const source = readFileSync(new URL("./setting-choices.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/^\s*import\b|\bimport\s*\(|\brequire\s*\(/m);
  });
});

describe("completePanelLayout", () => {
  test("keeps the saved order and adds missing views to their default panels", () => {
    expect(completePanelLayout({ left: [], right: [] })).toEqual(defaultPanelLayout());
    expect(
      completePanelLayout({ left: ["chats", "pages"], right: ["projects", "explorer", "details"] }),
    ).toEqual({ left: ["chats", "pages"], right: ["projects", "explorer", "details"] });
    expect(completePanelLayout({ left: ["pages"], right: ["explorer"] })).toEqual({
      left: ["pages", "projects", "chats"],
      right: ["explorer", "details"],
    });
  });

  test("puts Details last in either panel", () => {
    expect(
      completePanelLayout({ left: ["details", "pages"], right: ["explorer", "projects", "chats"] }),
    ).toEqual({ left: ["pages", "details"], right: ["explorer", "projects", "chats"] });
  });
});

describe("movePanelView", () => {
  test("appends the moved view before Details if present", () => {
    const moved = movePanelView(defaultPanelLayout(), "explorer", "right");
    expect(moved).toEqual({
      left: ["pages", "projects", "chats"],
      right: ["explorer", "details"],
    });
    expect(movePanelView(moved, "pages", "right").right).toEqual(["explorer", "pages", "details"]);
    expect(movePanelView(moved, "explorer", "left")).toEqual({
      left: ["pages", "projects", "chats", "explorer"],
      right: ["details"],
    });
  });

  test("can leave a panel empty", () => {
    expect(movePanelView(defaultPanelLayout(), "details", "left")).toEqual({
      left: ["explorer", "pages", "projects", "chats", "details"],
      right: [],
    });
  });
});

describe("hidePatternProblem", () => {
  test("accepts glob patterns", () => {
    for (const pattern of ["**/*.log", "build", "*.{tmp,bak}", "**/[Tt]humbs.db", "**/~$*"]) {
      expect(hidePatternProblem(pattern)).toBeNull();
    }
  });

  test("names what's wrong with a pattern it can't use", () => {
    expect(hidePatternProblem("")).toBe("is empty");
    expect(hidePatternProblem("/build")).toBe(
      'starts with "/"; patterns match paths inside the Nest',
    );
    expect(hidePatternProblem("build\\out")).toBe('has a "\\"; use "/" between folders');
    expect(hidePatternProblem("./build")).toBe('starts with "./"; leave it off');
    expect(hidePatternProblem("!keep.txt")).toBe(
      'starts with "!"; hidden-file patterns have no exceptions',
    );
    expect(hidePatternProblem("node_modules/")).toBe(
      'ends with "/"; leave it off, a folder pattern hides what\'s inside',
    );
    expect(hidePatternProblem("**/[Tt")).toBe('has a "[" without its "]"');
    expect(hidePatternProblem("*.{tmp,bak")).toBe('has a "{" without its "}"');
  });
});

test("takes a custom opening zoom from 10% to 2000%, the zoom range", () => {
  expect(customZoomProblem(10)).toBeNull();
  expect(customZoomProblem(2000)).toBeNull();
  expect(customZoomProblem(9.5)).toBe("must be from 10 to 2000");
  expect(customZoomProblem(2001)).toBe("must be from 10 to 2000");
  expect(customZoomProblem(Number.NaN)).toBe("isn't a number");
});

test("takes a PDF's custom opening zoom from 25% to 500%, its zoom range", () => {
  expect(customZoomProblem(25, "pdf")).toBeNull();
  expect(customZoomProblem(500, "pdf")).toBeNull();
  expect(customZoomProblem(20, "pdf")).toBe("must be from 25 to 500");
  expect(customZoomProblem(600, "pdf")).toBe("must be from 25 to 500");
});

describe("numberSettingProblem", () => {
  test("accepts values inside the schema's limits", () => {
    expect(numberSettingProblem("source.warnAboveMB", 0.5)).toBeNull();
    expect(numberSettingProblem("source.downloadOnlyAboveMB", 200)).toBeNull();
    expect(numberSettingProblem("pages.warnAboveBlocks", 0)).toBeNull();
    expect(numberSettingProblem("pages.warnAboveBlocks", 20)).toBeNull();
  });

  test("names what's wrong with a value the schema refuses", () => {
    expect(numberSettingProblem("source.warnAboveMB", 0)).toBe("must be more than 0");
    expect(numberSettingProblem("source.downloadOnlyAboveMB", -1)).toBe("must be more than 0");
    expect(numberSettingProblem("pages.warnAboveBlocks", -1)).toBe("must be 0 or more");
    expect(numberSettingProblem("pages.warnAboveBlocks", 2.5)).toBe("must be a whole number");
    expect(numberSettingProblem("source.warnAboveMB", Number.NaN)).toBe("isn't a number");
  });
});

describe("sourceLimitProblem", () => {
  const values = { "source.warnAboveMB": 5, "source.downloadOnlyAboveMB": 50 };

  test("keeps the Download-only limit at or above the warning limit", () => {
    expect(sourceLimitProblem("source.downloadOnlyAboveMB", 5, values)).toBeNull();
    expect(sourceLimitProblem("source.warnAboveMB", 50, values)).toBeNull();
    expect(sourceLimitProblem("source.downloadOnlyAboveMB", 4, values)).toEqual({
      key: "source.downloadOnlyAboveMB",
      otherValue: 5,
    });
    expect(sourceLimitProblem("source.warnAboveMB", 60, values)).toEqual({
      key: "source.warnAboveMB",
      otherValue: 50,
    });
  });

  test("words the refusal for the Settings window and for other clients", () => {
    const download = sourceLimitProblem("source.downloadOnlyAboveMB", 4, values);
    const warn = sourceLimitProblem("source.warnAboveMB", 60, values);
    if (!download || !warn) throw new Error("expected both to be refused");
    expect(sourceLimitMessage(download, "this limit")).toBe(
      "Unable to set this limit lower than the warning limit (5 MB).",
    );
    expect(sourceLimitMessage(warn, "this limit")).toBe(
      "Unable to set this limit higher than the Download-only limit (50 MB).",
    );
    expect(sourceLimitMessage(download, "source.downloadOnlyAboveMB")).toBe(
      "Unable to set source.downloadOnlyAboveMB lower than the warning limit (5 MB).",
    );
    expect(sourceLimitMessage(warn, "source.warnAboveMB")).toBe(
      "Unable to set source.warnAboveMB higher than the Download-only limit (50 MB).",
    );
  });
});

describe("htmlScriptsInEffect", () => {
  const read = (
    status: "missing" | "ok" | "invalid",
    value: "run" | "block",
    source: "default" | "file" | "client",
  ) => ({
    status,
    values: { "preview.htmlScripts": value },
    sources: { "preview.htmlScripts": source },
  });

  test("follows the setting, and runs scripts by default", () => {
    expect(htmlScriptsInEffect(read("missing", "run", "default"))).toBe("run");
    expect(htmlScriptsInEffect(read("ok", "block", "file"))).toBe("block");
    expect(htmlScriptsInEffect(read("ok", "run", "file"))).toBe("run");
    // Another key's mistake doesn't change a value that was read.
    expect(htmlScriptsInEffect(read("invalid", "run", "file"))).toBe("run");
  });

  test("blocks scripts when a broken settings.json hides the user's choice", () => {
    expect(htmlScriptsInEffect(read("invalid", "run", "default"))).toBe("block");
  });
});

describe("time in trash", () => {
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;

  test("words Time in trash as the owner approved, with its choices and units in order", () => {
    expect(SETTING_TEXT["trash.retention"]).toEqual({
      title: "Time in trash",
      description:
        "Choose how long items stay in the trash before they're permanently deleted. This also applies to items already in the trash.",
    });
    expect(TRASH_RETENTION_CHOICES.map(({ label }) => label)).toEqual([
      "7 days",
      "30 days",
      "90 days",
      "1 year",
      "Never delete automatically",
      "Custom",
    ]);
    expect(TRASH_RETENTION_UNIT_CHOICES.map(({ label }) => label)).toEqual([
      "Hours",
      "Days",
      "Weeks",
      "Months",
    ]);
    expect(CUSTOM_RETENTION_TEXT).toEqual({
      amount: "Time in trash",
      unit: "Unit of time in trash",
    });
  });

  test("refuses the custom amounts the schema refuses, and says why", () => {
    const retention = NidoSettingsSchema.shape["trash.retention"];
    for (const amount of [0, 1, 999, 1000, 1.5]) {
      const problem = customRetentionProblem(amount);
      expect(retention.safeParse({ amount, unit: "hours" }).success).toBe(problem === null);
    }
    expect(customRetentionProblem(0)).toBe("must be from 1 to 999");
    expect(customRetentionProblem(1000)).toBe("must be from 1 to 999");
    expect(customRetentionProblem(1.5)).toBe("must be a whole number");
    expect(customRetentionProblem(Number.NaN)).toBe("isn't a number");
  });

  test("gives each choice its time: a year is 365 days, a week 7 and a month 30", () => {
    expect(trashRetentionMs("7-days")).toBe(7 * DAY);
    expect(trashRetentionMs("30-days")).toBe(30 * DAY);
    expect(trashRetentionMs("90-days")).toBe(90 * DAY);
    expect(trashRetentionMs("1-year")).toBe(365 * DAY);
    expect(trashRetentionMs("never")).toBeNull();
    expect(trashRetentionMs({ amount: 12, unit: "hours" })).toBe(12 * HOUR);
    expect(trashRetentionMs({ amount: 2, unit: "days" })).toBe(2 * DAY);
    expect(trashRetentionMs({ amount: 3, unit: "weeks" })).toBe(21 * DAY);
    expect(trashRetentionMs({ amount: 2, unit: "months" })).toBe(60 * DAY);
  });

  test("writes each named time but Never as a custom time of the same length", () => {
    const named = TRASH_RETENTION_VALUES.filter((value) => value !== "never");
    expect(Object.keys(TRASH_RETENTION_AS_CUSTOM)).toEqual(named);
    const days = { "7-days": 7, "30-days": 30, "90-days": 90, "1-year": 365 } as const;
    for (const name of named) {
      expect(trashRetentionMs(TRASH_RETENTION_AS_CUSTOM[name])).toBe(days[name] * DAY);
    }
  });

  test("puts each time in words for a sentence, singular for 1, and none for Never", () => {
    expect(trashRetentionText("7-days")).toBe("7 days");
    expect(trashRetentionText("30-days")).toBe("30 days");
    expect(trashRetentionText("90-days")).toBe("90 days");
    expect(trashRetentionText("1-year")).toBe("1 year");
    expect(trashRetentionText("never")).toBeNull();
    expect(trashRetentionText({ amount: 12, unit: "hours" })).toBe("12 hours");
    expect(trashRetentionText({ amount: 1, unit: "hours" })).toBe("1 hour");
    expect(trashRetentionText({ amount: 2, unit: "weeks" })).toBe("2 weeks");
    expect(trashRetentionText({ amount: 1, unit: "months" })).toBe("1 month");
    expect(trashRetentionText({ amount: 1, unit: "days" })).toBe("1 day");
  });
});
