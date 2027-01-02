import { z } from "zod";
import type { PageSortOrder, SortOrder } from "../content/content-contract.js";
import { DEFAULT_PAGE_SORT_ORDER, DEFAULT_SORT_ORDER } from "../content/item-sort.js";
import {
  ICON_ROLE_IDS,
  SOLAR_STYLES,
  type IconLibraryId,
  type IconRoleSource,
} from "../icons/icon-roles.js";
import {
  ACTIVITY_CONTEXT_IDS,
  defaultPanelLayout,
  PANEL_VIEW_IDS,
  type PanelLayout,
  ACTIVITY_INDICATOR_VALUES,
  FINISHED_REPLIES_VALUES,
  TODO_LIST_LENGTH_VALUES,
  TODO_LIST_PLACEMENT_VALUES,
  AUDIO_ARTWORK_VALUES,
  AUDIO_CONTROL_IDS,
  AUDIO_CONTROLS_DEFAULT,
  AUDIO_TIMELINE_VALUES,
  BUNDLED_FILE_ICON_THEME_IDS,
  BUNDLED_INTERFACE_ICON_THEME_IDS,
  BUNDLED_THEME_IDS,
  COLOR_THEME_CHOICES,
  CONTENTS_LAYOUT_VALUES,
  PROPERTY_LAYOUT_VALUES,
  DUPLICATE_NAMES_VALUES,
  DEFAULT_HIDDEN_PATTERNS,
  hidePatternProblem,
  HTML_SCRIPTS_VALUES,
  ICON_SIZE_VALUES,
  IMAGE_CONTROL_IDS,
  MAXIMIZE_HIDE_VALUES,
  MOUSE_DOUBLE_CLICK_VALUES,
  MOUSE_WHEEL_VALUES,
  OPENING_ZOOM_VALUES,
  PAGE_NAME_CASE_VALUES,
  PAGE_NAME_SEPARATOR_VALUES,
  PDF_CONTROL_IDS,
  PDF_OPENING_ZOOM_VALUES,
  PDF_PAGE_COLORS_VALUES,
  PDF_ZOOM_PERCENT_LIMITS,
  PIXELATED_FROM_VALUES,
  PREVIEW_BACKGROUND_VALUES,
  PREVIEW_CONTROLS_LAYOUT_VALUES,
  PREVIEW_CONTROLS_POSITIONS,
  PREVIEW_EDGE_VALUES,
  ROW_PLUS_VALUES,
  SIZE_VALUES,
  SORT_BY_VALUES,
  SORT_DIRECTION_VALUES,
  SORT_FOLDERS_VALUES,
  STYLE_TEMPLATE_VALUES,
  SURFACE_STYLE_VALUES,
  TAB_CLOSE_BUTTONS_VALUES,
  TAB_ORDER_VALUES,
  TOAST_POSITIONS,
  TRANSPARENT_IMAGES_VALUES,
  TRASH_RETENTION_AMOUNT_LIMITS,
  TRASH_RETENTION_UNITS,
  UNUSED_LIMIT_VALUES,
  TRASH_RETENTION_VALUES,
  VIDEO_CONTROL_IDS,
  VIDEO_CONTROLS_DEFAULT,
  ZOOM_PERCENT_LIMITS,
  ZOOM_STEPS_VALUES,
} from "./setting-choices.js";

// The theme ID lists, their display names and the pattern check live in the data-only
// `./setting-choices.ts`, so the Web can use them too.
export {
  BUNDLED_FILE_ICON_THEME_IDS,
  BUNDLED_INTERFACE_ICON_THEME_IDS,
  BUNDLED_THEME_IDS,
  COLOR_THEME_CHOICES,
  DEFAULT_HIDDEN_PATTERNS,
  hidePatternProblem,
};

/** A UUIDv7, the shape of item and Nest IDs (`../utils/id.ts`). */
export const UUIDV7_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Interface icon role IDs such as `ui.search` or `nido.page`, the shape `../icons/icon-roles.ts` uses. */
export const ICON_ROLE_ID_PATTERN = /^(ui|nido)(\.[a-z][a-z0-9-]*)+$/;

const SolarIconStyleSchema = z.enum(SOLAR_STYLES);

function plainIconSourceSchema<Library extends Exclude<IconLibraryId, "solar">>(library: Library) {
  return z.strictObject({ library: z.literal(library), name: z.string().min(1) });
}

// Built from the registry's library and style lists and tied to its `IconRoleSource`
// (`settings-keys.test.ts` checks both directions), so the two can't drift apart. Role IDs are
// checked against the registry in `settings-evaluate.ts` and `settings-edits.ts`; the Web
// resolver ignores icons it doesn't know.
export const IconSourceSchema = z.discriminatedUnion("library", [
  plainIconSourceSchema("hugeicons"),
  plainIconSourceSchema("lucide"),
  z.strictObject({
    library: z.literal("solar"),
    name: z.string().min(1),
    inactive: SolarIconStyleSchema.optional(),
    active: SolarIconStyleSchema.optional(),
  }),
]) satisfies z.ZodType<IconRoleSource>;

const IconOverridesForThemeSchema = z.record(
  z.string().regex(ICON_ROLE_ID_PATTERN),
  IconSourceSchema,
);

const HidePatternSchema = z.string().superRefine((pattern, context) => {
  const problem = hidePatternProblem(pattern);
  if (problem) context.addIssue({ code: "custom", message: `Pattern "${pattern}" ${problem}` });
});

/** One field of a sort order, with messages that name the field and its values. */
function sortField<const Values extends readonly [string, ...string[]]>(
  name: string,
  values: Values,
) {
  const choices = values.map((value) => `"${value}"`).join(", ");
  return z.enum(values, { error: `"${name}" must be one of ${choices}` });
}

const SortOrderSchema = z.strictObject({
  by: sortField("by", SORT_BY_VALUES),
  direction: sortField("direction", SORT_DIRECTION_VALUES),
  folders: sortField("folders", SORT_FOLDERS_VALUES),
}) satisfies z.ZodType<SortOrder>;

/**
 * The Pages list's order. An older Nido saved a Folders part too; it's still accepted, so those
 * files stay valid for editors and agents, and dropped, since Pages are all Pages.
 */
const PageSortOrderSchema = z
  .strictObject({
    by: sortField("by", SORT_BY_VALUES),
    direction: sortField("direction", SORT_DIRECTION_VALUES),
    folders: z
      .unknown()
      .optional()
      .describe("Ignored. Saved by an older Nido; the pages list has no Folders part."),
  })
  .transform(({ by, direction }) => ({ by, direction })) satisfies z.ZodType<PageSortOrder>;

/** Read the old left panel order only when `layout.views` is absent. */
export const OLD_ACTIVITY_BAR_ORDER_KEY = "activityBar.order";
export const OldActivityBarOrderSchema = z
  .array(z.enum(ACTIVITY_CONTEXT_IDS))
  .refine((ids) => new Set(ids).size === ids.length, { error: "Each context can be listed once" });

const PanelViewsSchema = z.array(z.enum(PANEL_VIEW_IDS));

/** List each view at most once across both panels. `completePanelLayout` fills in missing views. */
const PanelLayoutSchema = z
  .strictObject({ left: PanelViewsSchema, right: PanelViewsSchema })
  .refine(({ left, right }) => new Set([...left, ...right]).size === left.length + right.length, {
    error: "Each view can be listed once",
  }) satisfies z.ZodType<PanelLayout>;

const SizeInMBSchema = z.number().positive();

const ContentsLayoutSchema = z.enum(CONTENTS_LAYOUT_VALUES);
const PropertyLayoutSchema = z.enum(PROPERTY_LAYOUT_VALUES);

/** The buttons an image's or SVG's preview controls show besides those always shown. */
const ImageControlsSchema = z.array(z.enum(IMAGE_CONTROL_IDS));

/** The controls a video's preview controls show besides those always shown. */
const VideoControlsSchema = z.array(z.enum(VIDEO_CONTROL_IDS));

/** The controls an audio file's preview controls show besides those always shown. */
const AudioControlsSchema = z.array(z.enum(AUDIO_CONTROL_IDS));

/** A zoom mode, or a custom zoom in percent. */
const OpeningZoomSchema = z.union([
  z.enum(OPENING_ZOOM_VALUES),
  z.number().min(ZOOM_PERCENT_LIMITS.min).max(ZOOM_PERCENT_LIMITS.max),
]);

/** The buttons a PDF's preview controls show besides those always shown. */
const PdfControlsSchema = z.array(z.enum(PDF_CONTROL_IDS));

/** A PDF's zoom mode, or a custom zoom in percent. */
const PdfOpeningZoomSchema = z.union([
  z.enum(PDF_OPENING_ZOOM_VALUES),
  z.number().min(PDF_ZOOM_PERCENT_LIMITS.min).max(PDF_ZOOM_PERCENT_LIMITS.max),
]);

/** A named time in the trash, or a custom one: a whole number of hours, days, weeks or months. */
const TrashRetentionSchema = z.union([
  z.enum(TRASH_RETENTION_VALUES),
  z.strictObject({
    amount: z
      .number()
      .int()
      .min(TRASH_RETENTION_AMOUNT_LIMITS.min)
      .max(TRASH_RETENTION_AMOUNT_LIMITS.max),
    unit: z.enum(TRASH_RETENTION_UNITS),
  }),
]);

// The key registry: one zod schema per key, with its default and description. It is the single
// source for validation, the TypeScript types and the published JSON Schema.
const settingsShape = {
  "appearance.theme": z
    .enum(COLOR_THEME_CHOICES)
    .default("nido-light")
    .describe(
      "Color theme ID, or system to follow the system's light or dark mode. Nido ships nido-light and nido-dark.",
    ),
  "appearance.fileIconTheme": z
    .enum(BUNDLED_FILE_ICON_THEME_IDS)
    .default("modern-file-icons")
    .describe("File icon theme ID."),
  "appearance.interfaceIconTheme": z
    .enum(BUNDLED_INTERFACE_ICON_THEME_IDS)
    .default("nido-default")
    .describe("Interface icon theme ID."),
  "devices.signOutAfter": z
    .enum(UNUSED_LIMIT_VALUES)
    .default("30-days")
    .describe(
      "How long a browser can stay signed in without being used: 7-days, 30-days, 90-days, or never.",
    ),
  "connectedApps.removeAfter": z
    .enum(UNUSED_LIMIT_VALUES)
    .default("30-days")
    .describe(
      "How long a connected app can stay on the list without being used: 7-days, 30-days, 90-days, or never.",
    ),
  "appearance.toastPosition": z
    .enum(TOAST_POSITIONS)
    .default("bottom-right")
    .describe(
      "Where notifications appear: bottom-right, bottom-center, bottom-left, top-right, top-center, or top-left.",
    ),
  "appearance.styleTemplate": z
    .enum(STYLE_TEMPLATE_VALUES)
    .default("luma")
    .describe(
      "The style template: the shape, size and spacing of buttons, fields, menus and rows. luma is soft and round; rhea is the same look, more compact; vega is clean, with smaller corners and outlined fields; nova is vega's look, more compact; maia is round, with outlined fields; mira is the most compact, with smaller text and icons; lyra is square, with small text.",
    ),
  "appearance.size": z
    .enum(SIZE_VALUES)
    .default("normal")
    .describe(
      "How much room buttons, fields, menus and rows take, on any style template: small, normal or large (0.9, 1 or 1.1 times normal). Text, icons and page layout keep their size.",
    ),
  "appearance.interfaceIconSize": z
    .enum(ICON_SIZE_VALUES)
    .default("large")
    .describe(
      "Sets the icon size in the activity bar and at the top of each panel. Small uses 18 px in both places. Medium uses 21 px in the activity bar and 20 px at the top of each panel. Large uses 24 px and 22 px, respectively. The buttons stay the same size.",
    ),
  "appearance.fileIconSize": z
    .enum(ICON_SIZE_VALUES)
    .default("medium")
    .describe(
      "Sets the size of icons beside file, folder, page, and project names. Small, medium, and large use 1.4, 1.55, and 1.7 times the text size. Folder arrows use 12, 14, and 16 px in the same order. Row height stays the same.",
    ),
  "appearance.surfaceStyle": z
    .enum(SURFACE_STYLE_VALUES)
    .default("glass")
    .describe(
      "Glass gives menus, floating buttons, and the message box in chats a translucent, blurred background in the theme's colors. Dark glass (dark-glass) darkens all of them except the message box and the Latest message button. Solid makes all of them opaque. Systems that ask for less transparency or more contrast always get solid.",
    ),
  "appearance.glassTransparency": z
    .number()
    .int()
    .min(0)
    .max(30)
    .multipleOf(5)
    .default(15)
    .describe(
      "How see-through glass is, in percent, from 0 to 30 in steps of 5: menus, preview controls, other floating buttons, and the message box in chats. Has no effect while appearance.surfaceStyle is solid.",
    ),
  "layout.views": PanelLayoutSchema.default(defaultPanelLayout()).describe(
    `The views in the left and right side panels' activity bars, from the top, each listed once: ${PANEL_VIEW_IDS.join(", ")}. A panel can have none. A view left out goes last in the panel it starts in: details in the right one, the others in the left one. Details always shows last in its panel.`,
  ),
  "chats.conversation.activityIndicator": z
    .enum(ACTIVITY_INDICATOR_VALUES)
    .default("morphing-mark")
    .describe(
      "What a chat's status line shows while the agent works, before its words: a shape that turns and changes shape (morphing-mark), or a pulsing dot (dot). Both hold still with reduced motion.",
    ),
  "chats.conversation.sentToTop": z
    .boolean()
    .default(true)
    .describe(
      "Move a message you send near the top of the chat, with room below it for the reply. When off, and chats.conversation.followReplies is off too, your message shows just above the message box.",
    ),
  "chats.conversation.followReplies": z
    .boolean()
    .default(true)
    .describe(
      "Keep a chat that is at its end scrolled to the end as the reply grows. When off, the view stays in place.",
    ),
  "chats.conversation.finishedReplies": z
    .enum(FINISHED_REPLIES_VALUES)
    .default("answer-only")
    .describe(
      "For finished replies with steps, fold the notes, thoughts, steps, and permission decisions into one summary (answer-only), or keep notes visible and fold each group of steps separately (answer-and-notes). The final answer, errors, and any denial that stopped the reply stay visible.",
    ),
  "chats.conversation.todoListPlacement": z
    .enum(TODO_LIST_PLACEMENT_VALUES)
    .default("in-reply")
    .describe(
      "Where a chat's to-do list shows while the agent works: at the end of the reply, just above the status line (in-reply); above the message box (above-message-box); or where the agent first wrote it in the reply, with a one-line strip above the message box showing the current step (reply-and-strip). Once the reply ends, the list stays in the reply.",
    ),
  "chats.conversation.todoListLength": z
    .enum(TODO_LIST_LENGTH_VALUES)
    .default("around-current")
    .describe(
      "How much of a chat's to-do list longer than 5 steps shows: 5 steps around the current one, with a button to show all (around-current); every step (full); or one line with the current step, which opens to the full list (one-line).",
    ),
  "maximize.hide": z
    .enum(MAXIMIZE_HIDE_VALUES)
    .default("other-panels")
    .describe(
      "What Maximize hides besides the main panel: the other panels (other-panels), also the tabs row (panels-and-tabs), or also the tabs row and the item row (everything-else). The viewer's toolbar always stays.",
    ),
  "appearance.iconOverrides": z
    .record(z.string().min(1), IconOverridesForThemeSchema)
    .default({})
    .describe(
      "Interface icon overrides, keyed by interface icon theme ID and then by role ID. Role IDs come from the icon role registry; unknown roles are ignored with a warning.",
    ),
  "files.hideDotfiles": z
    .boolean()
    .default(true)
    .describe("Hide files and folders whose name starts with a dot."),
  "files.hideGitIgnored": z
    .boolean()
    .default(false)
    .describe("Hide items Git ignores. When off, they show dimmed."),
  "files.hide": z
    .array(HidePatternSchema)
    .default(DEFAULT_HIDDEN_PATTERNS)
    .describe(
      "Glob patterns for items to hide, matched against the path inside the Nest, such as **/*.log. A pattern that matches a folder hides everything in it. Your list replaces the default list.",
    ),
  "files.dragAndDrop": z
    .boolean()
    .default(true)
    .describe(
      "Drag files and folders to move them. Hold Alt (Option on a Mac) while dragging to copy instead.",
    ),
  "files.duplicateNames": z
    .enum(DUPLICATE_NAMES_VALUES)
    .default("ask")
    .describe(
      "What happens when you upload, move, copy, or restore an item and its name is already taken in the target location. Nido uses this setting when no choice is given. With ask, Nido reports that the name is taken so the app or command can ask what to do. With keep-both, Nido gives the incoming item an available name such as name (2), or name (restored) for a restore. With replace, Nido moves the existing item to trash and puts the incoming item in its place without asking. Nido refuses to rename or create an item when the chosen name is already taken.",
    ),
  "trash.retention": TrashRetentionSchema.default("30-days").describe(
    `How long items stay in the trash before Nido deletes them permanently: 7-days, 30-days, 90-days, 1-year, never, or a custom time such as { "amount": 12, "unit": "hours" }, with a whole number from ${TRASH_RETENTION_AMOUNT_LIMITS.min} to ${TRASH_RETENTION_AMOUNT_LIMITS.max} and hours, days, weeks, or months. A week is 7 days and a month is 30 days. Applies to items already in the trash.`,
  ),
  "versionHistory.readableByOtherAccounts": z
    .boolean()
    .default(false)
    .describe(
      "Allow other accounts to read versions. Includes versions of files they can't open in the Nest.",
    ),
  "explorer.sortOrder": SortOrderSchema.default(DEFAULT_SORT_ORDER).describe(
    "How folders list their items: by name, modified, created, kind, or size; ascending or descending; folders first, last, or mixed.",
  ),
  "pages.sortOrder": PageSortOrderSchema.default(DEFAULT_PAGE_SORT_ORDER).describe(
    "How the pages list orders its folder groups and the pages in each: by name, modified, created, kind, or size; ascending or descending.",
  ),
  "pages.plusClick": z
    .enum(ROW_PLUS_VALUES)
    .default("page")
    .describe('What the "+" button on a page, folder, or project creates in the Pages list.'),
  "explorer.plusClick": z
    .enum(ROW_PLUS_VALUES)
    .default("page")
    .describe('What the "+" button on a page, folder, or project creates in Explorer.'),
  "projects.plusClick": z
    .enum(ROW_PLUS_VALUES)
    .default("page")
    .describe('What the "+" button on a project creates in the Projects list.'),
  "editor.openInNewTab": z
    .boolean()
    .default(false)
    .describe("Open every item in a new tab, instead of the current one."),
  "editor.tabCloseButtons": z
    .enum(TAB_CLOSE_BUTTONS_VALUES)
    .default("all")
    .describe(
      "Choose which tabs show a close button: all tabs (all), or the current active tab plus tabs when you hover over them (current-and-hover).",
    ),
  "editor.tabAfterClose": z
    .enum(TAB_ORDER_VALUES)
    .default("most-recent")
    .describe(
      "Choose which tab to change to when closing the active tab: the last used tab (most-recent), or the tab next to it (row-order).",
    ),
  "editor.tabSwitchOrder": z
    .enum(TAB_ORDER_VALUES)
    .default("most-recent")
    .describe(
      "How the tabs get switched with the keyboard shortcut: last used first (most-recent), or in the order of the tabs row (row-order).",
    ),
  "editor.tabLimit": z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe("Maximum number of tabs that can be open at once. 0 means no limit."),
  "editor.tableColumnPadding": z
    .boolean()
    .default(true)
    .describe("Automatically manage spaces in columns when making table edits."),
  "contents.layout": ContentsLayoutSchema.default("grid").describe(
    "How Contents mode shows a folder's items, grid or list, unless the folder has its own layout in contents.folderLayouts.",
  ),
  "contents.folderLayouts": z
    .record(z.string().regex(UUIDV7_PATTERN), ContentsLayoutSchema)
    .default({})
    .describe(
      "Folders with their own Contents mode layout, chosen with the layout toggle: the folder's item ID, or the Nest's ID for its top folder, and grid or list. These folders don't follow contents.layout.",
    ),
  "source.warnAboveMB": SizeInMBSchema.default(5).describe(
    "Ask before opening a file's source above this size, in MB (1 MB = 1,048,576 bytes).",
  ),
  "source.downloadOnlyAboveMB": SizeInMBSchema.default(50).describe(
    "Offer only a download for a file's source above this size, in MB (1 MB = 1,048,576 bytes). Can't be lower than source.warnAboveMB.",
  ),
  "source.wrapLongLines": z
    .boolean()
    .default(true)
    .describe(
      "Wrap lines that are wider than the view in Source mode. When off, the view scrolls sideways.",
    ),
  "preview.htmlScripts": z
    .enum(HTML_SCRIPTS_VALUES)
    .default("run")
    .describe(
      "Whether an HTML file's scripts run in Preview mode, in a frame sealed off from Nido and the internet (run), or not at all (block).",
    ),
  "preview.audioDetailsLimitMB": SizeInMBSchema.default(16).describe(
    "How much of an audio file is read for its title, artist, album, duration, and cover art, in MB (1 MB = 1,048,576 bytes). Details stored past it aren't shown.",
  ),
  "preview.coverArtLimitMB": SizeInMBSchema.default(5).describe(
    "The largest cover art image shown for an audio file, in MB (1 MB = 1,048,576 bytes). A larger one isn't shown.",
  ),
  "preview.background": z
    .enum(PREVIEW_BACKGROUND_VALUES)
    .default("page")
    .describe(
      "The color of Preview mode's area behind a file: the page's own (page), the theme's subtle color (subtle), or always dark (dark). On subtle and dark the area has rounded corners.",
    ),
  "preview.edge": z
    .enum(PREVIEW_EDGE_VALUES)
    .default("shadow")
    .describe(
      "What Preview mode draws around an image, SVG, or video: a soft shadow (shadow), a thin line (border), or nothing (none).",
    ),
  "preview.transparentImages": z
    .enum(TRANSPARENT_IMAGES_VALUES)
    .default("checkerboard")
    .describe(
      "What shows behind an image's or SVG's transparent parts in Preview mode: a checkerboard in the theme's colors (checkerboard), an always light or always dark one (light-checkerboard, dark-checkerboard), solid white (#FFFFFF), gray (#767676), or black (#000000), or the area's own background (none).",
    ),
  "preview.controlsPosition": z
    .enum(PREVIEW_CONTROLS_POSITIONS)
    .default("bottom-center")
    .describe(
      "Where Preview mode's controls appear: bottom-right, bottom-center, bottom-left, top-right, top-center, or top-left.",
    ),
  "preview.controlsLayout": z
    .enum(PREVIEW_CONTROLS_LAYOUT_VALUES)
    .default("floating")
    .describe(
      "Whether Preview mode's controls float over the file (floating), sit in a bar of their own beside it (docked), or, for videos only, sit in a full-width bar along the video's bottom edge (over-video; other files float). Docked controls never hide.",
    ),
  "preview.hideControlsWhenIdle": z
    .boolean()
    .default(true)
    .describe(
      "Hide preview controls, unless docked, after preview.hideControlsDelay seconds with no pointer, key, or touch input. A video's or audio file's controls hide only while it plays.",
    ),
  "preview.hideControlsDelay": z
    .number()
    .positive()
    .default(2)
    .describe("Seconds without input before preview controls hide, unless docked."),
  "preview.controls": z
    .strictObject({
      image: ImageControlsSchema.default(["size"]),
      svg: ImageControlsSchema.default(["size"]),
      pdf: PdfControlsSchema.default([...PDF_CONTROL_IDS]),
      video: VideoControlsSchema.default([...VIDEO_CONTROLS_DEFAULT]),
      audio: AudioControlsSchema.default([...AUDIO_CONTROLS_DEFAULT]),
    })
    .default({
      image: ["size"],
      svg: ["size"],
      pdf: [...PDF_CONTROL_IDS],
      video: [...VIDEO_CONTROLS_DEFAULT],
      audio: [...AUDIO_CONTROLS_DEFAULT],
    })
    .describe(
      "The buttons Preview mode's controls show for each file type, besides those always shown. image and svg always show zoom out, the zoom level, and zoom in, and can add size, the dimensions and size. pdf always shows the page number, zoom out, the zoom level, and zoom in, and can add pages (previous and next page), search, thumbnails, and download. video always shows play and pause, the timeline, and full screen, and can add time, volume, captions (when the video has a captions file), zoom-out, zoom-level, zoom-in, speed (playback speed), pip (picture in picture), and loop. audio always shows play and pause, the timeline, and the time, and can add volume, speed (playback speed), and loop. Hidden buttons stay in the controls' More controls menu.",
    ),
  "preview.openingZoom": z
    .strictObject({
      image: OpeningZoomSchema.default("fit-if-larger"),
      svg: OpeningZoomSchema.default("fit"),
      pdf: PdfOpeningZoomSchema.default("fit-width-up-to-125"),
      video: OpeningZoomSchema.default("fit-if-larger"),
    })
    .default({
      image: "fit-if-larger",
      svg: "fit",
      pdf: "fit-width-up-to-125",
      video: "fit-if-larger",
    })
    .describe(
      `The zoom each file type opens at in Preview mode. image, svg, and video: fit only when larger than the area (fit-if-larger), always fit (fit), fit the width (fit-width), 100% (actual-size), or a percent from ${ZOOM_PERCENT_LIMITS.min} to ${ZOOM_PERCENT_LIMITS.max}. pdf: fit the page width but no more than 125% (fit-width-up-to-125), fit the whole page (fit), fit the page width (fit-width), or a percent from ${PDF_ZOOM_PERCENT_LIMITS.min} to ${PDF_ZOOM_PERCENT_LIMITS.max}.`,
    ),
  "preview.zoomSteps": z
    .enum(ZOOM_STEPS_VALUES)
    .default("standard")
    .describe(
      "How far each zoom in or out from the buttons and keys goes: through 10% to 90% by 10, then 100, 150, 200, 300, 500, 700, 1000, 1500, and 2000% (standard), by a factor of 1.1 (fine), or by a factor of 2 (double).",
    ),
  "preview.mouseWheel": z
    .enum(MOUSE_WHEEL_VALUES)
    .default("pan")
    .describe(
      "What the mouse wheel does over a file in Preview mode: move it (pan) or zoom it (zoom). The wheel with Ctrl or Cmd held, and a pinch, always zoom.",
    ),
  "preview.mouseDoubleClick": z
    .enum(MOUSE_DOUBLE_CLICK_VALUES)
    .default("fit-or-actual-size")
    .describe(
      "What a double-click on a file does in Preview mode: switch between fit and 100% (fit-or-actual-size), zoom in one step at the pointer (zoom-in), or nothing (nothing).",
    ),
  "preview.animateZoom": z
    .boolean()
    .default(true)
    .describe("Animate zooming in and out in Preview mode. Reduced motion always skips it."),
  "preview.autoplayVideos": z
    .boolean()
    .default(false)
    .describe("Start playing a video, muted, when it opens in Preview mode."),
  "preview.loop": z
    .boolean()
    .default(false)
    .describe(
      "Play a video or audio file again from the start when it ends in Preview mode. Each file's Loop control can change it while the file is open.",
    ),
  "preview.audioTimeline": z
    .enum(AUDIO_TIMELINE_VALUES)
    .default("waveform")
    .describe(
      "How an audio file's timeline looks in Preview mode's controls: the sound's shape as bars that fill as it plays (waveform), or a thin bar (progress-bar). A file longer than preview.waveformLimitMinutes, or one the browser can't decode, shows the thin bar.",
    ),
  "preview.waveformLimitMinutes": z
    .number()
    .int()
    .positive()
    .default(20)
    .describe(
      "The longest audio file, in whole minutes, that shows a waveform timeline. The browser downloads and decodes the whole file to draw one.",
    ),
  "preview.audioArtwork": z
    .enum(AUDIO_ARTWORK_VALUES)
    .default("cover-art")
    .describe(
      "What shows above an audio file's timeline in Preview mode: its cover art with its title and artist, or the file-type icon and file name when it has none (cover-art), always the file-type icon and file name (icon-and-name), or nothing (nothing).",
    ),
  "preview.pixelatedFrom": z
    .enum(PIXELATED_FROM_VALUES)
    .default("from-300")
    .describe(
      "From which zoom a bitmap image shows its pixels as sharp squares instead of smoothing them: from-200, from-300, from-400, or never. SVGs always stay sharp.",
    ),
  "preview.pdfPageColors": z
    .enum(PDF_PAGE_COLORS_VALUES)
    .default("original")
    .describe(
      "How PDF pages look in Preview mode while a dark theme is on: in their own colors (original), or as dark pages with light text (dark), which also turns pictures gray with light and dark swapped. Light themes always show the original colors.",
    ),
  "pages.warnAboveBlocks": z
    .number()
    .int()
    .min(0)
    .default(2000)
    .describe("Ask before opening a page with more blocks than this. 0 never asks."),
  "pages.propertyLayout": PropertyLayoutSchema.default("full").describe(
    "How properties appear below a page's title, unless the page has its own layout in pages.ownPropertyLayouts: a row for each (full), one row of values (compact), only their heading (minimized), or not at all (hidden).",
  ),
  "pages.ownPropertyLayouts": z
    .record(z.string().regex(UUIDV7_PATTERN), PropertyLayoutSchema)
    .default({})
    .describe(
      "Pages with their own property layout, chosen on the page: the page's item ID, and full, compact, minimized, or hidden. These pages don't follow pages.propertyLayout.",
    ),
  "pages.checkSpelling": z
    .boolean()
    .default(true)
    .describe("Underline misspelled words while editing a page. The browser checks the spelling."),
  "pages.nameSeparator": z
    .enum(PAGE_NAME_SEPARATOR_VALUES)
    .default("dash")
    .describe("Choose how spaces in a title like “Trip Plan” appear in the folder name."),
  "pages.nameCase": z
    .enum(PAGE_NAME_CASE_VALUES)
    .default("lowercase")
    .describe("Choose whether a title like “iPhone” keeps its capital letters in the folder name."),
};

export const NidoSettingsSchema = z.strictObject(settingsShape);

/** The clients that can keep their own values, in `"[web]"` and `"[cli]"` blocks. */
export const SETTING_CLIENTS = ["web", "cli"] as const;

/** The keys a client block may set. Appearance, sort and size keys are always shared. */
export const CLIENT_OVERRIDABLE_KEYS = [
  "files.hideDotfiles",
  "files.hideGitIgnored",
  "files.hide",
] as const satisfies readonly (keyof typeof settingsShape)[];

const ClientSettingsSchema = z.strictObject(
  Object.fromEntries(CLIENT_OVERRIDABLE_KEYS.map((key) => [key, settingsShape[key].optional()])),
);

export type NidoSettings = z.output<typeof NidoSettingsSchema>;
export type SettingKey = keyof NidoSettings;
/** A theme Nido ships. */
export type ThemeId = (typeof BUNDLED_THEME_IDS)[number];
/** Color theme's value: a theme, or `system`. */
export type ColorThemeChoice = NidoSettings["appearance.theme"];
/** Style template's value: one of Nido's style templates. */
export type StyleTemplateId = NidoSettings["appearance.styleTemplate"];
/** Size's value: how much room controls take. */
export type SizeId = NidoSettings["appearance.size"];
/** Both icon size settings accept the same values. */
export type IconSizeId = NidoSettings["appearance.interfaceIconSize"];
export type FileIconThemeId = NidoSettings["appearance.fileIconTheme"];
export type InterfaceIconThemeId = NidoSettings["appearance.interfaceIconTheme"];
/** An icon override's artwork: the registry's `IconRoleSource`, under the settings name. */
export type SettingsIconSource = IconRoleSource;

export const SETTING_KEYS = NidoSettingsSchema.keyof().options;

export type SettingClient = (typeof SETTING_CLIENTS)[number];
export type ClientOverridableKey = (typeof CLIENT_OVERRIDABLE_KEYS)[number];

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(settingsShape, key);
}

export function isClientOverridableKey(key: string): key is ClientOverridableKey {
  return CLIENT_OVERRIDABLE_KEYS.some((overridable) => overridable === key);
}

/** The block a client's values live in, such as `"[cli]"`. */
export function clientBlockKey(client: SettingClient): string {
  return `[${client}]`;
}

export function settingSchema(key: SettingKey): z.ZodType {
  return settingsShape[key];
}

export function settingDescription(key: SettingKey): string {
  return settingsShape[key].description ?? "";
}

export function defaultSettings(): NidoSettings {
  return NidoSettingsSchema.parse({});
}

/** JSON Schema for settings.json, for agents and editors. `$schema` is allowed and ignored. */
export function createSettingsJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(
    z.strictObject({
      $schema: z.string().optional().describe("Optional link to a JSON Schema; Nido ignores it."),
      ...settingsShape,
      [OLD_ACTIVITY_BAR_ORDER_KEY]: OldActivityBarOrderSchema.optional()
        .describe("Replaced by layout.views. Read only while layout.views isn't set.")
        .meta({ deprecated: true }),
      "[web]": ClientSettingsSchema.optional().describe("Values for the Web app only."),
      "[cli]": ClientSettingsSchema.optional().describe("Values for the nido command only."),
    }),
    {
      io: "input",
      // Lists the registered role IDs so agents and editors can see them. Reading stays lenient:
      // an unknown role is a warning, not an invalid value.
      override: ({ zodSchema, jsonSchema }) => {
        if (zodSchema === IconOverridesForThemeSchema) {
          jsonSchema.propertyNames = { enum: [...ICON_ROLE_IDS] };
        }
        if (zodSchema === PanelViewsSchema) jsonSchema.uniqueItems = true;
      },
    },
  );
}
