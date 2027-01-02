// The simple settings' allowed values and display names, the Settings window's titles,
// descriptions, units and number limits, the settings a client's answers follow, and the
// `files.hide` pattern, number and Source limit checks, and the times items stay in the trash, as
// plain data and pure functions.
// The Web imports it through `@nido/core/setting-choices` and bundles it, so it imports nothing
// (repo-structure.md).

// Each theme value is the ID of a theme the user has. Today each key accepts only the themes
// Nido ships; when installable themes arrive, validation becomes "any installed theme of that
// kind", with a safe fallback when a chosen theme is uninstalled.
export const BUNDLED_THEME_IDS = ["nido-light", "nido-dark"] as const;
/** Color theme's values: a theme, or `system` for the light or dark theme the system's mode asks for. */
export const COLOR_THEME_CHOICES = [...BUNDLED_THEME_IDS, "system"] as const;
export const BUNDLED_FILE_ICON_THEME_IDS = ["modern-file-icons"] as const;
export const BUNDLED_INTERFACE_ICON_THEME_IDS = ["nido-default"] as const;

/** How long a device or a connected app can go unused. */
export const UNUSED_LIMIT_VALUES = ["7-days", "30-days", "90-days", "never"] as const;

export function unusedLimitDays(value: (typeof UNUSED_LIMIT_VALUES)[number]): number | null {
  return value === "never" ? null : Number.parseInt(value, 10);
}

const UNUSED_LIMIT_LABELS = {
  "7-days": "7 days",
  "30-days": "30 days",
  "90-days": "90 days",
  never: "Never",
} as const;

// The first toast position is the default.
export const TOAST_POSITIONS = [
  "bottom-right",
  "bottom-center",
  "bottom-left",
  "top-right",
  "top-center",
  "top-left",
] as const;

export const SORT_BY_VALUES = ["name", "modified", "created", "kind", "size"] as const;
export const SORT_DIRECTION_VALUES = ["ascending", "descending"] as const;
export const SORT_FOLDERS_VALUES = ["first", "last", "mixed"] as const;
export const HTML_SCRIPTS_VALUES = ["run", "block"] as const;
// How PDF pages look in dark themes. The default comes first.
export const PDF_PAGE_COLORS_VALUES = ["original", "dark"] as const;
export const PREVIEW_BACKGROUND_VALUES = ["page", "subtle", "dark"] as const;
export const PREVIEW_EDGE_VALUES = ["shadow", "border", "none"] as const;
export const TRANSPARENT_IMAGES_VALUES = [
  "checkerboard",
  "light-checkerboard",
  "dark-checkerboard",
  "white",
  "gray",
  "black",
  "none",
] as const;

export const CONTENTS_LAYOUT_VALUES = ["grid", "list"] as const;

// How a page shows its properties, from the most to the least. The default comes first.
export const PROPERTY_LAYOUT_VALUES = ["full", "compact", "minimized", "hidden"] as const;

// What Maximize hides besides the other panels, from the least to the most. The default comes first.
export const MAXIMIZE_HIDE_VALUES = ["other-panels", "panels-and-tabs", "everything-else"] as const;

// What a chat's status line shows while the agent works. The default comes first.
export const ACTIVITY_INDICATOR_VALUES = ["morphing-mark", "dot"] as const;

// Whether notes stay visible when a reply’s steps fold. The default comes first.
export const FINISHED_REPLIES_VALUES = ["answer-only", "answer-and-notes"] as const;

// Where a reply's to-do list shows while the agent works. The default comes first.
export const TODO_LIST_PLACEMENT_VALUES = [
  "in-reply",
  "above-message-box",
  "reply-and-strip",
] as const;

// How much of a long to-do list shows. The default comes first.
export const TODO_LIST_LENGTH_VALUES = ["around-current", "full", "one-line"] as const;

// Which tabs show a close button. The default comes first.
export const TAB_CLOSE_BUTTONS_VALUES = ["all", "current-and-hover"] as const;

// What clicking the + on a sidebar row makes, in each list. The default comes first.
export const ROW_PLUS_VALUES = ["page", "folder", "file", "project"] as const;

/** The lists whose rows have a +, each with its own `<list>.plusClick` setting. */
export const ROW_PLUS_LISTS = ["pages", "explorer", "projects"] as const;
export type RowPlusList = (typeof ROW_PLUS_LISTS)[number];

// The order of tabs for showing one after a close, and for switching tabs. The default comes first.
export const TAB_ORDER_VALUES = ["most-recent", "row-order"] as const;

// Where Preview's controls show, in display order; the default is bottom-center.
export const PREVIEW_CONTROLS_POSITIONS = TOAST_POSITIONS;
// Over video is for videos only; every other file shows floating controls instead.
export const PREVIEW_CONTROLS_LAYOUT_VALUES = ["floating", "docked", "over-video"] as const;
// How the audio controls' timeline looks. The default comes first.
export const AUDIO_TIMELINE_VALUES = ["waveform", "progress-bar"] as const;
// What shows above the audio timeline. The default comes first.
export const AUDIO_ARTWORK_VALUES = ["cover-art", "icon-and-name", "nothing"] as const;
export const ZOOM_STEPS_VALUES = ["standard", "fine", "double"] as const;
export const MOUSE_WHEEL_VALUES = ["pan", "zoom"] as const;
export const MOUSE_DOUBLE_CLICK_VALUES = ["fit-or-actual-size", "zoom-in", "nothing"] as const;
/** What happens when an item lands where one with its name already exists, unless the call says. */
export const DUPLICATE_NAMES_VALUES = ["ask", "keep-both", "replace"] as const;
// Word separator for page and project folder names. The default comes first.
export const PAGE_NAME_SEPARATOR_VALUES = ["dash", "underscore", "period", "space"] as const;
// Capitalization for page and project folder names. The default comes first.
export const PAGE_NAME_CASE_VALUES = ["lowercase", "keep"] as const;
// From which zoom bitmap images show their pixels, in display order; the default is from-300.
export const PIXELATED_FROM_VALUES = ["from-200", "from-300", "from-400", "never"] as const;
export const SURFACE_STYLE_VALUES = ["glass", "solid", "dark-glass"] as const;
// How much room controls take, in display order; the default is normal. `@nido/ui`'s `tokens.css`
// scales its size unit by 0.9 for small and 1.1 for large.
export const SIZE_VALUES = ["small", "normal", "large"] as const;
// Both icon settings list sizes in this order. Interface icons default to Large and file icons to
// Medium. The dimensions are in `@nido/ui/tokens.css`.
export const ICON_SIZE_VALUES = ["small", "medium", "large"] as const;
// Nido's style templates, in display order; the default is luma. `@nido/ui`'s `tokens.css` has a
// block of shared values for each.
export const STYLE_TEMPLATE_VALUES = [
  "luma",
  "rhea",
  "vega",
  "nova",
  "maia",
  "mira",
  "lyra",
] as const;

/**
 * List views in default order. Web supplies the names and icons.
 */
export const ACTIVITY_CONTEXT_IDS = ["explorer", "pages", "projects", "chats"] as const;
export type ActivityContextId = (typeof ACTIVITY_CONTEXT_IDS)[number];

/** Every view a side panel can show. */
export const PANEL_VIEW_IDS = [...ACTIVITY_CONTEXT_IDS, "details"] as const;
export type PanelViewId = (typeof PANEL_VIEW_IDS)[number];

/** `layout.views` lists each panel’s views from top to bottom. */
export type PanelLayout = { left: PanelViewId[]; right: PanelViewId[] };

/** Start with list views on the left and Details on the right. */
export function defaultPanelLayout(): PanelLayout {
  return { left: [...ACTIVITY_CONTEXT_IDS], right: ["details"] };
}

/**
 * Append missing views to their default panels so older layouts include new views.
 * Keep Details last in either panel.
 */
export function completePanelLayout(saved: PanelLayout): PanelLayout {
  const listed = new Set([...saved.left, ...saved.right]);
  const start = defaultPanelLayout();
  const views = (side: keyof PanelLayout) => {
    const all = [...saved[side], ...start[side].filter((id) => !listed.has(id))];
    const lists = all.filter((id) => id !== "details");
    return lists.length < all.length ? [...lists, "details" as const] : lists;
  };
  return { left: views("left"), right: views("right") };
}

/** Append the view to the destination panel, just above Details if present. */
export function movePanelView(
  layout: PanelLayout,
  view: PanelViewId,
  to: keyof PanelLayout,
): PanelLayout {
  const without = {
    left: layout.left.filter((id) => id !== view),
    right: layout.right.filter((id) => id !== view),
  };
  return completePanelLayout({ ...without, [to]: [...without[to], view] });
}

/** The zoom a file opens at, besides a custom percent (`ZOOM_PERCENT_LIMITS`). */
export const OPENING_ZOOM_VALUES = ["fit-if-larger", "fit", "fit-width", "actual-size"] as const;

/** The zoom range, in percent: 100% shows one image pixel per CSS pixel. */
export const ZOOM_PERCENT_LIMITS = { min: 10, max: 2000 } as const;

/** The zoom a PDF opens at, besides a custom percent (`PDF_ZOOM_PERCENT_LIMITS`). */
export const PDF_OPENING_ZOOM_VALUES = ["fit-width-up-to-125", "fit", "fit-width"] as const;

/** A PDF's zoom range, in percent: 100% shows a page at its printed size. */
export const PDF_ZOOM_PERCENT_LIMITS = { min: 25, max: 500 } as const;

/** The file types that zoom, whose Opening zoom the Settings window lists, in display order. */
export const OPENING_ZOOM_TYPES = ["image", "svg", "pdf", "video"] as const;

/** The file types whose preview controls the Settings window lists, in display order. */
export const PREVIEW_CONTROL_TYPES = [...OPENING_ZOOM_TYPES, "audio"] as const;

/** The buttons an image's or SVG's preview controls can show or hide. */
export const IMAGE_CONTROL_IDS = ["size"] as const;

/** The buttons a PDF's preview controls can show or hide, in toolbar order. */
export const PDF_CONTROL_IDS = ["pages", "search", "thumbnails", "download"] as const;

/** The controls a video's preview controls can show or hide, in toolbar order. */
export const VIDEO_CONTROL_IDS = [
  "time",
  "volume",
  "captions",
  "zoom-out",
  "zoom-level",
  "zoom-in",
  "speed",
  "pip",
  "loop",
] as const;

/** The video controls Preview controls show by default; the rest wait in More controls. */
export const VIDEO_CONTROLS_DEFAULT: readonly (typeof VIDEO_CONTROL_IDS)[number][] = [
  "time",
  "volume",
  "captions",
  "zoom-out",
  "zoom-level",
  "zoom-in",
];

/** The controls an audio file's preview controls can show or hide, in toolbar order. */
export const AUDIO_CONTROL_IDS = ["volume", "speed", "loop"] as const;

/** The audio controls Preview controls show by default; the rest wait in More controls. */
export const AUDIO_CONTROLS_DEFAULT: readonly (typeof AUDIO_CONTROL_IDS)[number][] = ["volume"];

export type SettingChoice<T extends string = string> = { value: T; label: string };

/** At least one choice, so the first can stand in before a value is known. */
export type SettingChoices<T extends string = string> = readonly [
  SettingChoice<T>,
  ...SettingChoice<T>[],
];

function choices<T extends string>(
  ids: readonly [T, ...T[]],
  labels: Record<T, string>,
): SettingChoices<T> {
  const [first, ...rest] = ids;
  const choice = (value: T) => ({ value, label: labels[value] });
  return [choice(first), ...rest.map(choice)];
}

// The row +'s choices, the same in each list.
const ROW_PLUS_LABELS = { page: "Page", folder: "Folder", file: "File", project: "Project" };

/** Each simple setting's allowed values and display names, in display order. */
export const SETTING_CHOICES = {
  "appearance.theme": choices(COLOR_THEME_CHOICES, {
    "nido-light": "Light",
    "nido-dark": "Dark",
    system: "System",
  }),
  "appearance.fileIconTheme": choices(BUNDLED_FILE_ICON_THEME_IDS, {
    "modern-file-icons": "Modern File Icons",
  }),
  "appearance.interfaceIconTheme": choices(BUNDLED_INTERFACE_ICON_THEME_IDS, {
    "nido-default": "Nido default",
  }),
  "devices.signOutAfter": choices(UNUSED_LIMIT_VALUES, UNUSED_LIMIT_LABELS),
  "connectedApps.removeAfter": choices(UNUSED_LIMIT_VALUES, UNUSED_LIMIT_LABELS),
  "appearance.toastPosition": choices(TOAST_POSITIONS, {
    "bottom-right": "Bottom right",
    "bottom-center": "Bottom center",
    "bottom-left": "Bottom left",
    "top-right": "Top right",
    "top-center": "Top center",
    "top-left": "Top left",
  }),
  "preview.htmlScripts": choices(HTML_SCRIPTS_VALUES, {
    run: "Run scripts",
    block: "Block scripts",
  }),
  "preview.pdfPageColors": choices(PDF_PAGE_COLORS_VALUES, {
    original: "Original colors",
    dark: "Dark pages",
  }),
  "preview.background": choices(PREVIEW_BACKGROUND_VALUES, {
    page: "Page",
    subtle: "Subtle",
    dark: "Dark",
  }),
  "preview.edge": choices(PREVIEW_EDGE_VALUES, {
    shadow: "Shadow",
    border: "Border",
    none: "None",
  }),
  "preview.transparentImages": choices(TRANSPARENT_IMAGES_VALUES, {
    checkerboard: "Checkerboard",
    "light-checkerboard": "Light checkerboard",
    "dark-checkerboard": "Dark checkerboard",
    white: "White",
    gray: "Gray",
    black: "Black",
    none: "None",
  }),
  "contents.layout": choices(CONTENTS_LAYOUT_VALUES, { grid: "Grid", list: "List" }),
  "pages.propertyLayout": choices(PROPERTY_LAYOUT_VALUES, {
    full: "Full",
    compact: "Compact",
    minimized: "Minimized",
    hidden: "Hidden",
  }),
  "pages.nameSeparator": choices(PAGE_NAME_SEPARATOR_VALUES, {
    dash: "Dash (trip-plan)",
    underscore: "Underscore (trip_plan)",
    period: "Period (trip.plan)",
    space: "Space (trip plan)",
  }),
  "pages.nameCase": choices(PAGE_NAME_CASE_VALUES, {
    lowercase: "Lowercase (iphone)",
    keep: "Keep capitals (iPhone)",
  }),
  "files.duplicateNames": choices(DUPLICATE_NAMES_VALUES, {
    ask: "Ask every time",
    "keep-both": "Keep both",
    replace: "Replace (existing item goes to trash)",
  }),
  "editor.tabCloseButtons": choices(TAB_CLOSE_BUTTONS_VALUES, {
    all: "All tabs",
    "current-and-hover": "Current tab and hover",
  }),
  "editor.tabAfterClose": choices(TAB_ORDER_VALUES, {
    "most-recent": "Most recent",
    "row-order": "Row order",
  }),
  "editor.tabSwitchOrder": choices(TAB_ORDER_VALUES, {
    "most-recent": "Most recent",
    "row-order": "Row order",
  }),
  "chats.conversation.activityIndicator": choices(ACTIVITY_INDICATOR_VALUES, {
    "morphing-mark": "Morphing mark",
    dot: "Dot",
  }),
  "chats.conversation.finishedReplies": choices(FINISHED_REPLIES_VALUES, {
    "answer-only": "Answer only",
    "answer-and-notes": "Answer and notes",
  }),
  "chats.conversation.todoListPlacement": choices(TODO_LIST_PLACEMENT_VALUES, {
    "in-reply": "In the reply",
    "above-message-box": "Above the message box",
    "reply-and-strip": "In the reply, with a strip above the message box",
  }),
  "chats.conversation.todoListLength": choices(TODO_LIST_LENGTH_VALUES, {
    "around-current": "5 steps around the current one",
    full: "Full list",
    "one-line": "One line",
  }),
  "pages.plusClick": choices(ROW_PLUS_VALUES, ROW_PLUS_LABELS),
  "explorer.plusClick": choices(ROW_PLUS_VALUES, ROW_PLUS_LABELS),
  "projects.plusClick": choices(ROW_PLUS_VALUES, ROW_PLUS_LABELS),
  "maximize.hide": choices(MAXIMIZE_HIDE_VALUES, {
    "other-panels": "Other panels",
    "panels-and-tabs": "Other panels and tabs",
    "everything-else": "Everything else",
  }),
  "appearance.styleTemplate": choices(STYLE_TEMPLATE_VALUES, {
    luma: "Soft",
    rhea: "Compact",
    vega: "Clean",
    nova: "Trim",
    maia: "Outlined",
    mira: "Dense",
    lyra: "Sharp",
  }),
  "appearance.size": choices(SIZE_VALUES, {
    small: "Small",
    normal: "Normal",
    large: "Large",
  }),
  "appearance.interfaceIconSize": choices(ICON_SIZE_VALUES, {
    small: "Small",
    medium: "Medium",
    large: "Large",
  }),
  "appearance.fileIconSize": choices(ICON_SIZE_VALUES, {
    small: "Small",
    medium: "Medium",
    large: "Large",
  }),
  "appearance.surfaceStyle": choices(SURFACE_STYLE_VALUES, {
    glass: "Glass",
    solid: "Solid",
    "dark-glass": "Dark glass",
  }),
  "preview.controlsPosition": choices(PREVIEW_CONTROLS_POSITIONS, {
    "bottom-right": "Bottom right",
    "bottom-center": "Bottom center",
    "bottom-left": "Bottom left",
    "top-right": "Top right",
    "top-center": "Top center",
    "top-left": "Top left",
  }),
  "preview.controlsLayout": choices(PREVIEW_CONTROLS_LAYOUT_VALUES, {
    floating: "Floating",
    docked: "Docked",
    "over-video": "Over video",
  }),
  "preview.audioTimeline": choices(AUDIO_TIMELINE_VALUES, {
    waveform: "Waveform",
    "progress-bar": "Progress bar",
  }),
  "preview.audioArtwork": choices(AUDIO_ARTWORK_VALUES, {
    "cover-art": "Cover art",
    "icon-and-name": "Icon and name",
    nothing: "Nothing",
  }),
  "preview.zoomSteps": choices(ZOOM_STEPS_VALUES, {
    standard: "Standard",
    fine: "Fine",
    double: "Double",
  }),
  "preview.mouseWheel": choices(MOUSE_WHEEL_VALUES, { pan: "Pan", zoom: "Zoom" }),
  "preview.mouseDoubleClick": choices(MOUSE_DOUBLE_CLICK_VALUES, {
    "fit-or-actual-size": "Fit or 100%",
    "zoom-in": "Zoom in",
    nothing: "Nothing",
  }),
  "preview.pixelatedFrom": choices(PIXELATED_FROM_VALUES, {
    "from-200": "From 200%",
    "from-300": "From 300%",
    "from-400": "From 400%",
    never: "Never",
  }),
};

/** The Opening zoom choices, in display order; Custom takes a percent in its own field. */
export const OPENING_ZOOM_CHOICES = [
  ...choices(OPENING_ZOOM_VALUES, {
    "fit-if-larger": "Fit if larger",
    fit: "Fit",
    "fit-width": "Fit width",
    "actual-size": "Actual size",
  }),
  { value: "custom", label: "Custom" },
] as const satisfies readonly SettingChoice[];

/** A PDF's Opening zoom choices, in display order; Custom takes a percent in its own field. */
export const PDF_OPENING_ZOOM_CHOICES = [
  ...choices(PDF_OPENING_ZOOM_VALUES, {
    "fit-width-up-to-125": "Fit width, up to 125%",
    fit: "Fit page",
    "fit-width": "Fit width",
  }),
  { value: "custom", label: "Custom" },
] as const satisfies readonly SettingChoice[];

type PreviewControlType = (typeof PREVIEW_CONTROL_TYPES)[number];
type OpeningZoomType = (typeof OPENING_ZOOM_TYPES)[number];

/** Each file type's Opening zoom choices and the range its Custom percent takes. */
export const OPENING_ZOOM_BY_TYPE = {
  image: { choices: OPENING_ZOOM_CHOICES, limits: ZOOM_PERCENT_LIMITS },
  svg: { choices: OPENING_ZOOM_CHOICES, limits: ZOOM_PERCENT_LIMITS },
  pdf: { choices: PDF_OPENING_ZOOM_CHOICES, limits: PDF_ZOOM_PERCENT_LIMITS },
  video: { choices: OPENING_ZOOM_CHOICES, limits: ZOOM_PERCENT_LIMITS },
} as const satisfies Record<
  OpeningZoomType,
  {
    choices: readonly SettingChoice[];
    limits: { readonly min: number; readonly max: number };
  }
>;

/** The Custom opening zoom's field: its label and unit. */
export const CUSTOM_ZOOM_TEXT = { label: "Custom zoom", unit: "%" } as const;

/**
 * Why `value` can't be a custom opening zoom for `type` (`OPENING_ZOOM_BY_TYPE`), or null when it
 * can.
 */
export function customZoomProblem(value: number, type: OpeningZoomType = "image"): string | null {
  const { min, max } = OPENING_ZOOM_BY_TYPE[type].limits;
  if (!Number.isFinite(value)) return "isn't a number";
  return value < min || value > max ? `must be from ${min} to ${max}` : null;
}

/** How long items stay in the trash, besides a custom time (`TRASH_RETENTION_AMOUNT_LIMITS`). */
export const TRASH_RETENTION_VALUES = ["7-days", "30-days", "90-days", "1-year", "never"] as const;

/** The units a custom time in the trash takes, in display order. */
export const TRASH_RETENTION_UNITS = ["hours", "days", "weeks", "months"] as const;

/** The whole numbers a custom time in the trash takes, in any unit. */
export const TRASH_RETENTION_AMOUNT_LIMITS = { min: 1, max: 999 } as const;

type TrashRetentionName = (typeof TRASH_RETENTION_VALUES)[number];
type TrashRetentionUnit = (typeof TRASH_RETENTION_UNITS)[number];

/** A custom time in the trash, such as 12 hours. */
export type CustomTrashRetention = { amount: number; unit: TrashRetentionUnit };

/**
 * `trash.retention`'s value: a named time or a custom one. Mirrors the schema in
 * `settings-keys.ts`, which this module can't import.
 */
export type TrashRetention = TrashRetentionName | CustomTrashRetention;

/** Time in trash's choices, in display order; Custom takes an amount and a unit of its own. */
export const TRASH_RETENTION_CHOICES = [
  ...choices(TRASH_RETENTION_VALUES, {
    "7-days": "7 days",
    "30-days": "30 days",
    "90-days": "90 days",
    "1-year": "1 year",
    never: "Never delete automatically",
  }),
  { value: "custom", label: "Custom" },
] as const satisfies readonly SettingChoice[];

/** The unit list beside a custom time's amount, in display order. */
export const TRASH_RETENTION_UNIT_CHOICES = choices(TRASH_RETENTION_UNITS, {
  hours: "Hours",
  days: "Days",
  weeks: "Weeks",
  months: "Months",
});

/** The accessible names of a custom time's amount field and unit list. */
export const CUSTOM_RETENTION_TEXT = {
  amount: "Time in trash",
  unit: "Unit of time in trash",
} as const;

/** Each named time as a custom one, so picking Custom starts at the time already chosen. */
export const TRASH_RETENTION_AS_CUSTOM = {
  "7-days": { amount: 7, unit: "days" },
  "30-days": { amount: 30, unit: "days" },
  "90-days": { amount: 90, unit: "days" },
  "1-year": { amount: 365, unit: "days" },
} as const satisfies Record<Exclude<TrashRetentionName, "never">, CustomTrashRetention>;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// A week is 7 days and a month is 30 days.
const RETENTION_UNIT_MS = {
  hours: HOUR_MS,
  days: DAY_MS,
  weeks: 7 * DAY_MS,
  months: 30 * DAY_MS,
} as const satisfies Record<TrashRetentionUnit, number>;

/** Why `amount` can't be a custom time in the trash, or null when it can. */
export function customRetentionProblem(amount: number): string | null {
  const { min, max } = TRASH_RETENTION_AMOUNT_LIMITS;
  if (!Number.isFinite(amount)) return "isn't a number";
  if (amount < min || amount > max) return `must be from ${min} to ${max}`;
  if (!Number.isInteger(amount)) return "must be a whole number";
  return null;
}

/** How long an item stays in the trash, in milliseconds, or null when it stays until deleted. */
export function trashRetentionMs(retention: TrashRetention): number | null {
  if (retention === "never") return null;
  const { amount, unit } =
    typeof retention === "string" ? TRASH_RETENTION_AS_CUSTOM[retention] : retention;
  return amount * RETENTION_UNIT_MS[unit];
}

/** A custom time's unit in words, singular and plural: "1 hour", "12 hours". */
const RETENTION_UNIT_WORDS = {
  hours: ["hour", "hours"],
  days: ["day", "days"],
  weeks: ["week", "weeks"],
  months: ["month", "months"],
} as const satisfies Record<TrashRetentionUnit, readonly [string, string]>;

/**
 * The time in trash in words, for a sentence: a named time's label ("30 days", "1 year"), or a
 * custom time's amount and unit ("12 hours", "1 week"). Null for "Never".
 */
export function trashRetentionText(retention: TrashRetention): string | null {
  if (retention === "never") return null;
  if (typeof retention === "string") {
    return TRASH_RETENTION_CHOICES.find((choice) => choice.value === retention)?.label ?? null;
  }
  const [one, many] = RETENTION_UNIT_WORDS[retention.unit];
  return `${retention.amount} ${retention.amount === 1 ? one : many}`;
}

/** Each file type's name in the per-type rows of Preview controls and Opening zoom. */
export const PREVIEW_CONTROL_TYPE_LABELS = {
  image: "Images",
  svg: "SVGs",
  pdf: "PDFs",
  video: "Videos",
  audio: "Audio files",
} as const satisfies Record<PreviewControlType, string>;

/**
 * Each file type's preview controls checklist: the buttons always shown, checked and locked, and
 * the ones the user can hide, in toolbar order.
 */
export const PREVIEW_CONTROLS_CHECKLISTS = {
  image: {
    required: ["Zoom out", "Zoom level", "Zoom in"],
    optional: choices(IMAGE_CONTROL_IDS, { size: "Dimensions and size" }),
  },
  svg: {
    required: ["Zoom out", "Zoom level", "Zoom in"],
    optional: choices(IMAGE_CONTROL_IDS, { size: "Dimensions and size" }),
  },
  pdf: {
    required: ["Page number", "Zoom out", "Zoom level", "Zoom in"],
    optional: choices(PDF_CONTROL_IDS, {
      pages: "Previous and next page",
      search: "Search",
      thumbnails: "Thumbnails",
      download: "Download",
    }),
  },
  video: {
    required: ["Play and pause", "Timeline", "Full screen"],
    optional: choices(VIDEO_CONTROL_IDS, {
      time: "Time",
      volume: "Volume",
      captions: "Captions",
      "zoom-out": "Zoom out",
      "zoom-level": "Zoom level",
      "zoom-in": "Zoom in",
      speed: "Playback speed",
      pip: "Picture in picture",
      loop: "Loop",
    }),
  },
  audio: {
    required: ["Play and pause", "Timeline", "Time"],
    optional: choices(AUDIO_CONTROL_IDS, {
      volume: "Volume",
      speed: "Playback speed",
      loop: "Loop",
    }),
  },
} as const satisfies Record<
  PreviewControlType,
  { required: readonly string[]; optional: SettingChoices }
>;

/**
 * Each setting has a title and may have a description and a note. The three menus
 * in "New items" share the section description instead of repeating it on each menu.
 */
export type SettingText = { title: string; description?: string; note?: string };

/** User-facing titles and descriptions; the schema's `.describe()` texts are for developers. */
export const SETTING_TEXT = {
  "appearance.theme": {
    title: "Color theme",
    description: "Light or dark colors for everything in Nido.",
  },
  "appearance.fileIconTheme": {
    title: "File icon pack",
    description: "Icons for files and folders.",
  },
  "appearance.interfaceIconTheme": {
    title: "Interface icon pack",
    description: "Icons for Nido's buttons, menus, and navigation.",
  },
  "devices.signOutAfter": {
    title: "Sign out inactive devices",
    description: "Signs out devices you haven't used for the selected time.",
  },
  "connectedApps.removeAfter": {
    title: "Remove unused apps",
    description:
      "Choose how long an app can go unused before it's removed. You can connect it again later.",
  },
  "versionHistory.readableByOtherAccounts": {
    title: "Allow other accounts to read versions",
    description: "Includes versions of files they can't open in the Nest.",
  },
  "appearance.toastPosition": {
    title: "Notification position",
    description: "Choose where notifications appear on the screen.",
  },
  "layout.views": {
    title: "View order",
    description: "Order of views within each panel, from top to bottom.",
    note: "To move a view, press and hold its row here or its icon in the activity bar, then drag it.",
  },
  "chats.conversation.activityIndicator": {
    title: "Activity indicator",
    description: "Choose how agent activity is displayed.",
  },
  "chats.conversation.sentToTop": {
    title: "Move new messages to the top",
    description: "Make room below your message for the reply.",
  },
  "chats.conversation.followReplies": {
    title: "Scroll automatically during replies",
    description: "Keep the newest text in view as the agent writes.",
  },
  "chats.conversation.finishedReplies": {
    title: "Finished replies",
    description: "Choose which sections stay expanded after an agent finishes.",
  },
  "chats.conversation.todoListPlacement": {
    title: "To-do list placement",
    description: "Where the agent's to-do list shows while it works.",
  },
  "chats.conversation.todoListLength": {
    title: "To-do list length",
    description: "How much of a long to-do list shows.",
  },
  "maximize.hide": {
    title: "Elements to hide when maximizing",
    description: "Which interface elements get hidden when a panel gets maximized.",
  },
  "appearance.styleTemplate": {
    title: "Style template",
    description: "Shape, size, and spacing of Nido's interface.",
  },
  "appearance.size": {
    title: "Size",
    description: "How much room buttons, fields, and rows take.",
  },
  "appearance.interfaceIconSize": {
    title: "Interface icon size",
    description: "Resizes icons in the activity bar and at the top of each panel.",
  },
  "appearance.fileIconSize": {
    title: "File icon size",
    description:
      "Resizes the icons beside file, folder, page, and project names. Folder arrows change size too.",
  },
  "appearance.surfaceStyle": {
    title: "Surface style",
    description:
      "Choose a see-through or solid background for menus, floating buttons, and the message box.",
  },
  "appearance.glassTransparency": {
    title: "Transparency",
    description: "Choose how much shows through menus, floating buttons, and the message box.",
  },
  "appearance.iconOverrides": {
    title: "Icon overrides",
    description: "Choose a different icon for any part of Nido's interface.",
  },
  "files.hideDotfiles": {
    title: "Hide dotfiles",
    description: "Hide files and folders whose names start with a dot.",
  },
  "files.hideGitIgnored": {
    title: "Hide Git-ignored files",
    description: "Hide files and folders that Git ignores.",
  },
  "files.hide": {
    title: "Other hidden files",
    description: "Hide files and folders that match these patterns.",
  },
  "files.dragAndDrop": {
    title: "Drag files and folders to move them",
    description: "Hold Alt (Option on a Mac) while dragging to copy instead.",
  },
  "files.duplicateNames": {
    title: "Duplicate names",
    description:
      "Choose what happens when you upload, move, or restore an item that already exists in the target location.",
  },
  "trash.retention": {
    title: "Time in trash",
    description:
      "Choose how long items stay in the trash before they're permanently deleted. This also applies to items already in the trash.",
  },
  "editor.openInNewTab": {
    title: "Open items in new tabs",
    description: "Open folders, pages, and files in a new tab instead of the current one.",
  },
  "editor.tabCloseButtons": {
    title: "Close buttons on tabs",
    description: "Which tabs show a close button.",
  },
  "editor.tabAfterClose": {
    title: "Tab shown after closing",
    description: "Tab that shows after you close the current one.",
  },
  "editor.tabSwitchOrder": {
    title: "Tab switching order",
    description: "Order the keyboard moves through tabs.",
  },
  "editor.tabLimit": {
    title: "Open tab limit",
    description: "Maximum number of tabs that can be open at once.",
    note: "0 means no limit.",
  },
  "editor.tableColumnPadding": {
    title: "Column padding",
    description: "Automatically manage spaces in columns when making table edits.",
  },
  "contents.layout": {
    title: "Layout",
    description: "Show files and folders in Contents mode as a grid or a list.",
    note: "Changing the default layout won't affect layouts you chose for individual folders.",
  },
  // Not a row of its own: the Layout row's Reset selections button lists and clears it.
  "contents.folderLayouts": {
    title: "Folder layouts",
    description: "Folders with their own layout in Contents mode.",
  },
  // The Settings window shows a sort order's parts as their own rows (`SORT_ORDER_FIELD_TEXT`);
  // these name the setting as a whole, as every setting has a title.
  "explorer.sortOrder": {
    title: "Sort order",
    description: "How files and folders are ordered in the Explorer and in Contents mode.",
  },
  "pages.sortOrder": {
    title: "Sort order",
    description: "How pages are ordered in the pages list.",
  },
  // These menus share the description under "New items".
  "pages.plusClick": { title: "Pages" },
  "explorer.plusClick": { title: "Explorer" },
  "projects.plusClick": { title: "Projects" },
  "source.warnAboveMB": {
    title: "Warning limit",
    description: "Ask before opening a file larger than this in Source mode.",
  },
  "source.downloadOnlyAboveMB": {
    title: "Download-only limit",
    description: "Don't open files larger than this in Source mode.",
  },
  "source.wrapLongLines": {
    title: "Wrap long lines",
    description: "Wrap lines that are wider than the view. Off: scroll sideways.",
  },
  "preview.htmlScripts": {
    title: "Scripts in HTML files",
    description: "Run or block an HTML file's scripts in Preview mode.",
  },
  "pages.warnAboveBlocks": {
    title: "Warning limit",
    description: "Ask before opening a page with more blocks than this.",
  },
  "pages.propertyLayout": {
    title: "Property layout",
    description: "Choose how properties appear below the page title.",
    note: "Changing the default layout won't affect layouts you chose for individual pages.",
  },
  // Not a row of its own: a page's own layout is chosen on the page.
  "pages.ownPropertyLayouts": {
    title: "Pages with custom property layouts",
    description: "Pages with their own property layout.",
  },
  "pages.checkSpelling": {
    title: "Check spelling",
    description: "Underline misspelled words while editing.",
  },
  "pages.nameSeparator": {
    title: "Word separator",
    description: "Choose how spaces in a title like “Trip Plan” appear in the folder name.",
  },
  "pages.nameCase": {
    title: "Capitalization",
    description:
      "Choose whether a title like “iPhone” keeps its capital letters in the folder name.",
  },
  "preview.audioDetailsLimitMB": {
    title: "Audio details limit",
    description: "How much of an audio file is read for its title, artist, and cover.",
  },
  "preview.coverArtLimitMB": {
    title: "Cover art limit",
    description:
      "The largest size an audio file's cover art image can be for displaying it above the audio timeline.",
  },
  "preview.background": {
    title: "Preview background",
    description: "Color behind the file.",
  },
  "preview.edge": {
    title: "Preview edge",
    description: "Edge drawn around images, SVGs, and videos.",
  },
  "preview.transparentImages": {
    title: "Transparent images",
    description: "Background behind transparent images.",
  },
  "preview.controlsPosition": {
    title: "Preview controls position",
    description: "Where the zoom, playback, and page controls appear.",
  },
  "preview.controlsLayout": {
    title: "Preview controls layout",
    description:
      "Float preview controls over the file, dock them in a bar, or place them over the bottom of a video.",
  },
  "preview.hideControlsWhenIdle": {
    title: "Hide preview controls when idle",
    description: "Hide preview controls after a delay with no pointer, key, or touch input.",
  },
  "preview.hideControlsDelay": {
    title: "Hide delay",
    description: "Time without input before preview controls hide.",
  },
  "preview.controls": {
    title: "Preview controls",
    description: "Buttons shown in preview controls for each file type.",
    note: "Hidden buttons stay in More controls.",
  },
  "preview.openingZoom": {
    title: "Opening zoom",
    description: "Zoom level when a file opens.",
  },
  "preview.zoomSteps": {
    title: "Zoom steps",
    description: "Size of each zoom step from the buttons and keys.",
  },
  "preview.mouseWheel": {
    title: "Mouse wheel",
    description: "What the mouse wheel does over a file.",
  },
  "preview.mouseDoubleClick": {
    title: "Mouse double-click",
    description: "What a double-click does on a file.",
  },
  "preview.animateZoom": {
    title: "Animate zoom",
    description: "Animate zooming in and out.",
  },
  "preview.pixelatedFrom": {
    title: "Show pixels when zoomed in",
    description: "Zoom level at which image pixels show as sharp squares.",
  },
  "preview.pdfPageColors": {
    title: "PDF pages in dark themes",
    description: "How PDF pages look when a dark theme is on.",
  },
  "preview.autoplayVideos": {
    title: "Autoplay videos",
    description: "Start videos muted when they open.",
  },
  "preview.loop": {
    title: "Loop video and audio",
    description: "Play again from the start when playback ends.",
  },
  "preview.audioTimeline": {
    title: "Audio timeline",
    description: "How the timeline looks in the audio controls.",
  },
  "preview.waveformLimitMinutes": {
    title: "Waveform limit",
    description: "The longest time an audio file can be for showing a waveform timeline.",
  },
  "preview.audioArtwork": {
    title: "Audio artwork",
    description: "What shows above the audio timeline.",
  },
} as const satisfies Record<TitledSettingKey, SettingText>;

/** What a notice says when the shortcut turns `chats.conversation.followReplies` on or off. */
export const FOLLOW_REPLIES_NOTICE = {
  on: "Automatic scrolling on",
  off: "Automatic scrolling off",
} as const;

/**
 * The settings the Settings window shows by name. It lists only those in its categories, so it
 * doesn't show `versionHistory.readableByOtherAccounts` yet.
 */
export type TitledSettingKey =
  | SimpleSettingKey
  | "layout.views"
  | "chats.conversation.sentToTop"
  | "chats.conversation.followReplies"
  | "appearance.glassTransparency"
  | "appearance.iconOverrides"
  | "files.hideDotfiles"
  | "files.hideGitIgnored"
  | "files.hide"
  | "files.dragAndDrop"
  | "trash.retention"
  | "versionHistory.readableByOtherAccounts"
  | "explorer.sortOrder"
  | "pages.sortOrder"
  | "editor.openInNewTab"
  | "editor.tableColumnPadding"
  | "source.wrapLongLines"
  | "contents.folderLayouts"
  | "preview.hideControlsWhenIdle"
  | "preview.controls"
  | "preview.openingZoom"
  | "preview.animateZoom"
  | "preview.autoplayVideos"
  | "preview.loop"
  | "pages.checkSpelling"
  | "pages.ownPropertyLayouts"
  | NumberSettingKey;

/** What each number setting counts, shown after its field. */
export const SETTING_UNITS = {
  "source.warnAboveMB": "MB",
  "source.downloadOnlyAboveMB": "MB",
  "pages.warnAboveBlocks": "blocks",
  "editor.tabLimit": "tabs",
  "preview.audioDetailsLimitMB": "MB",
  "preview.coverArtLimitMB": "MB",
  "preview.hideControlsDelay": "seconds",
  "preview.waveformLimitMinutes": "minutes",
} as const;

/** A setting the Settings window edits as a number with a unit. */
export type NumberSettingKey = keyof typeof SETTING_UNITS;

/**
 * The smallest value a number setting takes (`min`, allowed only when `minAllowed`), and whether
 * it must be a whole number. Mirrors the schema in `settings-keys.ts`, which this module can't
 * import; `setting-choices.test.ts` checks the two match.
 */
export type NumberSettingLimits = { min: number; minAllowed: boolean; integer: boolean };

export const SETTING_NUMBER_LIMITS = {
  "source.warnAboveMB": { min: 0, minAllowed: false, integer: false },
  "source.downloadOnlyAboveMB": { min: 0, minAllowed: false, integer: false },
  "pages.warnAboveBlocks": { min: 0, minAllowed: true, integer: true },
  "editor.tabLimit": { min: 0, minAllowed: true, integer: true },
  "preview.audioDetailsLimitMB": { min: 0, minAllowed: false, integer: false },
  "preview.coverArtLimitMB": { min: 0, minAllowed: false, integer: false },
  "preview.hideControlsDelay": { min: 0, minAllowed: false, integer: false },
  "preview.waveformLimitMinutes": { min: 0, minAllowed: false, integer: true },
} as const satisfies Record<NumberSettingKey, NumberSettingLimits>;

/**
 * Why `value` can't be saved for `key`, or null when it can: the checks one number setting makes
 * on its own. The rule between the two Source mode limits is `sourceLimitProblem`.
 */
export function numberSettingProblem(key: NumberSettingKey, value: number): string | null {
  const { min, minAllowed, integer } = SETTING_NUMBER_LIMITS[key];
  if (!Number.isFinite(value)) return "isn't a number";
  if (minAllowed && value < min) return `must be ${min} or more`;
  if (!minAllowed && value <= min) return `must be more than ${min}`;
  if (integer && !Number.isInteger(value)) return "must be a whole number";
  return null;
}

const WARN_LIMIT = "source.warnAboveMB";
const DOWNLOAD_ONLY_LIMIT = "source.downloadOnlyAboveMB";

/** The two Source mode limits, which have a rule between them. */
export type SourceLimitKey = typeof WARN_LIMIT | typeof DOWNLOAD_ONLY_LIMIT;

export function isSourceLimitKey(key: string): key is SourceLimitKey {
  return key === WARN_LIMIT || key === DOWNLOAD_ONLY_LIMIT;
}

/** A Source mode limit that would cross the other: which one, and the other limit's value. */
export type SourceLimitProblem = { key: SourceLimitKey; otherValue: number };

/**
 * The rule between the Source mode limits: the Download-only limit can't be lower than the warning
 * limit (equal is allowed). Returns why `value` can't be set for `key` given the limits' current
 * `values` (the other one's is used), or null when it can. Every write goes through this, so no
 * client saves a crossed pair; the schema doesn't hold the rule, so a settings.json that breaks it
 * still loads.
 */
export function sourceLimitProblem(
  key: SourceLimitKey,
  value: number,
  values: Readonly<Record<SourceLimitKey, number>>,
): SourceLimitProblem | null {
  const otherValue = values[key === DOWNLOAD_ONLY_LIMIT ? WARN_LIMIT : DOWNLOAD_ONLY_LIMIT];
  const crossed = key === DOWNLOAD_ONLY_LIMIT ? value < otherValue : value > otherValue;
  return crossed ? { key, otherValue } : null;
}

/** How a crossed limit compares with the other, such as "lower than the warning limit (5 MB)". */
export function sourceLimitRelation({ key, otherValue }: SourceLimitProblem): string {
  return key === DOWNLOAD_ONLY_LIMIT
    ? `lower than the warning limit (${otherValue} ${SETTING_UNITS[WARN_LIMIT]})`
    : `higher than the Download-only limit (${otherValue} ${SETTING_UNITS[DOWNLOAD_ONLY_LIMIT]})`;
}

/**
 * The refusal for a crossed limit. `subject` is what the user is setting: "this limit" in the
 * Settings window, which shows the field's own title, or the setting key everywhere else.
 */
export function sourceLimitMessage(problem: SourceLimitProblem, subject: string): string {
  return `Unable to set ${subject} ${sourceLimitRelation(problem)}.`;
}

type HtmlScripts = (typeof HTML_SCRIPTS_VALUES)[number];

/** What `htmlScriptsInEffect` reads: a settings snapshot, typed here as this module imports nothing. */
export type HtmlScriptsRead = {
  status: "missing" | "ok" | "invalid";
  values: { "preview.htmlScripts": HtmlScripts };
  sources: { "preview.htmlScripts": "default" | "file" | "client" };
};

/**
 * Whether Preview mode runs an HTML file's scripts. A broken settings.json whose value for
 * `preview.htmlScripts` couldn't be read blocks them, since the user may have chosen Block; a
 * missing file or key is the default, Run. The API's policy and the Web's frame both use this.
 */
export function htmlScriptsInEffect({ status, values, sources }: HtmlScriptsRead): HtmlScripts {
  if (status === "invalid" && sources["preview.htmlScripts"] === "default") return "block";
  return values["preview.htmlScripts"];
}

/**
 * The small line under each style template's Nido name on its card in the Settings window: the
 * shadcn style it matches. Code, data and tests use the shadcn name (the template's value).
 */
export const STYLE_TEMPLATE_BASED_ON = {
  luma: "Based on shadcn's Luma",
  rhea: "Based on shadcn's Rhea",
  vega: "Based on shadcn's Vega",
  nova: "Based on shadcn's Nova",
  maia: "Based on shadcn's Maia",
  mira: "Based on shadcn's Mira",
  lyra: "Based on shadcn's Lyra",
} as const satisfies Record<(typeof STYLE_TEMPLATE_VALUES)[number], string>;

/** A setting with a fixed list of values, which the Settings window draws as one control. */
export type SimpleSettingKey = keyof typeof SETTING_CHOICES;

export function isSimpleSettingKey(key: string): key is SimpleSettingKey {
  return Object.hasOwn(SETTING_CHOICES, key);
}

const SORT_DIRECTION_TEXT: SettingText = {
  title: "Order",
  description: "Sort A to Z, newest first, or the reverse.",
};

/**
 * Each part of a sort order as its own setting row, in display order. The Pages list has no
 * Folders part: Pages are all Pages.
 */
export const SORT_ORDER_FIELD_TEXT = {
  "explorer.sortOrder": {
    by: {
      title: "Sort by",
      description: "Order files and folders in the Explorer and Contents mode.",
    },
    direction: SORT_DIRECTION_TEXT,
    folders: {
      title: "Folders",
      description: "Show folders before files, after them, or mixed in with them.",
    },
  },
  "pages.sortOrder": {
    by: {
      title: "Sort by",
      description: "Order pages and their folder groups by name, date, kind, or size.",
    },
    direction: SORT_DIRECTION_TEXT,
  },
} as const satisfies Record<"explorer.sortOrder" | "pages.sortOrder", Record<string, SettingText>>;

/** The choices for the Sort by and Folders parts of a sort order, in display order. */
export const SORT_ORDER_CHOICES = {
  by: choices(SORT_BY_VALUES, {
    name: "Name",
    modified: "Date modified",
    created: "Date created",
    kind: "Kind",
    size: "Size",
  }),
  folders: choices(SORT_FOLDERS_VALUES, {
    first: "First",
    last: "Last",
    mixed: "Mixed with files",
  }),
};

type SortBy = (typeof SORT_BY_VALUES)[number];
type SortDirection = (typeof SORT_DIRECTION_VALUES)[number];

// Each Sort by choice's Order labels, in display order: the likelier order comes first.
const SORT_DIRECTION_CHOICES: Record<SortBy, SettingChoices<SortDirection>> = {
  name: [
    { value: "ascending", label: "A to Z" },
    { value: "descending", label: "Z to A" },
  ],
  kind: [
    { value: "ascending", label: "A to Z" },
    { value: "descending", label: "Z to A" },
  ],
  modified: [
    { value: "descending", label: "Newest first" },
    { value: "ascending", label: "Oldest first" },
  ],
  created: [
    { value: "descending", label: "Newest first" },
    { value: "ascending", label: "Oldest first" },
  ],
  size: [
    { value: "ascending", label: "Smallest first" },
    { value: "descending", label: "Largest first" },
  ],
};

/** The Order choices for a Sort by choice; the stored values are the same for all of them. */
export function sortDirectionChoices(by: SortBy): SettingChoices<SortDirection> {
  return SORT_DIRECTION_CHOICES[by];
}

/**
 * The settings the API's list, text and audio details answers follow for a client: the hidden-file
 * rules, both sort orders, the Source mode's size limits, the audio details limits and the time
 * in trash. A client reloads its answers when one changes.
 */
export const ANSWER_SETTING_KEYS = [
  "files.hideDotfiles",
  "files.hideGitIgnored",
  "files.hide",
  "explorer.sortOrder",
  "pages.sortOrder",
  "source.warnAboveMB",
  "source.downloadOnlyAboveMB",
  "preview.audioDetailsLimitMB",
  "preview.coverArtLimitMB",
  "trash.retention",
] as const;

export type AnswerSettingKey = (typeof ANSWER_SETTING_KEYS)[number];

export const DEFAULT_HIDDEN_PATTERNS = ["**/Thumbs.db", "**/desktop.ini", "**/~$*"];

/**
 * Keep this check here so path patterns and `files.hide` can share it.
 * The Web app bundles this module, so it must have no imports.
 */
export function unclosedBracket(pattern: string): "[" | "{" | null {
  let brackets = 0;
  let braces = 0;
  for (const character of pattern) {
    if (character === "[") brackets += 1;
    if (character === "]" && brackets > 0) brackets -= 1;
    if (character === "{") braces += 1;
    if (character === "}" && braces > 0) braces -= 1;
  }
  if (brackets > 0) return "[";
  return braces > 0 ? "{" : null;
}

/** Each fault a `files.hide` pattern can have, and how messages say it after the pattern. */
const HIDE_PATTERN_PROBLEMS = {
  empty: "is empty",
  "starts-with-slash": 'starts with "/"; patterns match paths inside the Nest',
  "starts-with-dot-slash": 'starts with "./"; leave it off',
  "starts-with-exclamation": 'starts with "!"; hidden-file patterns have no exceptions',
  "ends-with-slash": 'ends with "/"; leave it off, a folder pattern hides what\'s inside',
  backslash: 'has a "\\"; use "/" between folders',
  "open-bracket": 'has a "[" without its "]"',
  "open-brace": 'has a "{" without its "}"',
} as const;

export type HidePatternFault = keyof typeof HIDE_PATTERN_PROBLEMS;

/** What's wrong with a `files.hide` pattern, or null when it can be used. */
export function hidePatternFault(pattern: string): HidePatternFault | null {
  if (pattern === "") return "empty";
  if (pattern.startsWith("/")) return "starts-with-slash";
  if (pattern.startsWith("./")) return "starts-with-dot-slash";
  if (pattern.startsWith("!")) return "starts-with-exclamation";
  if (pattern.endsWith("/")) return "ends-with-slash";
  if (pattern.includes("\\")) return "backslash";
  const unclosed = unclosedBracket(pattern);
  if (unclosed === null) return null;
  return unclosed === "[" ? "open-bracket" : "open-brace";
}

/** Why a `files.hide` pattern can't be used, or null when it can. */
export function hidePatternProblem(pattern: string): string | null {
  const fault = hidePatternFault(pattern);
  return fault && HIDE_PATTERN_PROBLEMS[fault];
}
