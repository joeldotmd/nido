// Browser-safe registry: the Web imports its data and pure resolution functions through
// `@nido/core/icon-roles` (`.agents/rules/repo-structure.md`), so this module must not import anything.

/** The interface icon libraries, in display order. `settings.json` overrides accept the same list. */
export const ICON_LIBRARIES = ["hugeicons", "lucide", "solar"] as const;
export type IconLibraryId = (typeof ICON_LIBRARIES)[number];

/** Solar draws each icon in these styles. */
export const SOLAR_STYLES = ["linear", "bold"] as const;
export type SolarStyle = (typeof SOLAR_STYLES)[number];

/**
 * Artwork in one of the interface icon libraries. `name` is the package's own icon name. Core's
 * `IconSourceSchema` (`settings-keys.ts`) checks `settings.json` overrides against this same type.
 */
export type IconRoleSource =
  | { library: Exclude<IconLibraryId, "solar">; name: string }
  | {
      library: "solar";
      name: string;
      /** Defaults to Linear. */
      inactive?: SolarStyle;
      /** Defaults to Bold; applies only to roles with an active state. */
      active?: SolarStyle;
    };

/** The groups the Settings window lists roles in, in display order. */
export const ICON_ROLE_GROUPS = [
  { id: "navigation", label: "Navigation and sidebar" },
  { id: "viewer", label: "Viewer toolbar" },
  { id: "controls", label: "Lists, menus, and controls" },
  { id: "content", label: "Nido content" },
] as const;

export type IconRoleGroupId = (typeof ICON_ROLE_GROUPS)[number]["id"];

type IconRoleDefinition<Role extends string> = {
  /** User-facing name of the role's purpose, used in Settings, picker labels and documentation. */
  title: string;
  /** A short user-facing note shown under the title, only where the title needs one. */
  description?: string;
  /** Search words the Settings icon picker uses to suggest icons for this role. */
  keywords: readonly string[];
  /** Artwork, or another role this role inherits from (it changes whenever that role changes). */
  default: IconRoleSource | Role;
  /** Whether the role has an active/selected appearance; `active` is ignored otherwise. */
  hasActiveState: boolean;
  group: IconRoleGroupId;
};

// The type parameter checks that every role-valued default names a registered role.
function defineIconRoles<
  const Roles extends { [Id in keyof Roles]: IconRoleDefinition<Extract<keyof Roles, string>> },
>(roles: Roles) {
  return roles;
}

/**
 * Every UI and Nido-semantic icon role, named by purpose. Defaults are the Nido Default Icon
 * Mapping; only add a role-valued default when the child should follow its parent everywhere.
 */
export const ICON_ROLES = defineIconRoles({
  "ui.navigation.back": {
    title: "Back navigation",
    keywords: ["back", "previous", "left", "arrow"],
    default: { library: "hugeicons", name: "ChevronLeftIcon" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.navigation.forward": {
    title: "Forward navigation",
    keywords: ["forward", "next", "right", "arrow"],
    default: { library: "hugeicons", name: "ChevronRightIcon" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.navigation.projects": {
    title: "Projects destination",
    keywords: ["projects", "workspace", "folder", "board"],
    default: "nido.project",
    hasActiveState: true,
    group: "navigation",
  },
  "ui.navigation.trash": {
    title: "Trash",
    keywords: ["trash", "bin", "deleted", "remove", "garbage"],
    default: { library: "solar", name: "trash-bin-minimalistic" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.home": {
    title: "Home destination",
    keywords: ["home", "house", "start", "dashboard"],
    default: { library: "solar", name: "home" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.settings": {
    title: "Overall Settings and Appearance entry",
    keywords: ["settings", "preferences", "gear", "cog", "appearance"],
    default: { library: "solar", name: "settings" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.settings.general": {
    title: "General settings",
    keywords: ["general", "settings", "preferences", "gear"],
    default: { library: "solar", name: "settings" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.settings.devices": {
    title: "Devices settings",
    keywords: ["devices", "browsers", "sign in", "sign out", "phone"],
    default: { library: "lucide", name: "MonitorSmartphone" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.settings.appearance": {
    title: "Appearance settings",
    keywords: ["appearance", "theme", "palette", "colors", "icons"],
    default: { library: "solar", name: "palette" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.settings.editor": {
    title: "Editor settings",
    keywords: ["editor", "modes", "source", "page", "document"],
    default: { library: "solar", name: "document-text" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.settings.files": {
    title: "Files settings",
    keywords: ["files", "folders", "hidden", "dotfiles"],
    default: { library: "solar", name: "folder-with-files" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.settings.explorer": {
    title: "Explorer settings",
    keywords: ["explorer", "sorting", "sort", "order", "folders"],
    default: { library: "lucide", name: "Folders" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.settings.pages": {
    title: "Pages settings",
    keywords: ["pages", "sorting", "sort", "order", "documents"],
    default: { library: "hugeicons", name: "Files01Icon" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.settings.chats": {
    title: "Chats settings",
    keywords: ["chats", "conversations", "agents", "activity"],
    default: { library: "hugeicons", name: "BubbleChatIcon" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.settings.about": {
    title: "About Nido",
    keywords: ["about", "info", "information", "help", "credits"],
    default: { library: "solar", name: "info-circle" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.sidebar.toggle": {
    title: "Show or hide the left panel",
    keywords: ["sidebar", "left", "panel", "toggle", "layout"],
    default: { library: "hugeicons", name: "SidebarLeftIcon" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.panel.right-toggle": {
    title: "Show or hide the right panel",
    keywords: ["right", "panel", "details", "toggle", "layout"],
    default: { library: "hugeicons", name: "SidebarRightIcon" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.panel.maximize": {
    title: "Maximize a panel",
    keywords: ["maximize", "expand", "enlarge", "panel", "layout"],
    default: { library: "lucide", name: "Maximize" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.panel.restore": {
    title: "Restore a maximized panel",
    keywords: ["restore", "shrink", "collapse", "panel", "layout"],
    default: { library: "lucide", name: "Minimize" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.search": {
    title: "Search",
    keywords: ["search", "magnifier", "find"],
    default: { library: "solar", name: "magnifier" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.projection.explorer": {
    title: "Explorer view",
    keywords: ["explorer", "files", "folders", "tree"],
    default: { library: "lucide", name: "Folders" },
    hasActiveState: true,
    group: "navigation",
  },
  "ui.projection.pages": {
    title: "Pages view",
    keywords: ["pages", "documents", "files"],
    default: { library: "hugeicons", name: "Files01Icon" },
    hasActiveState: true,
    group: "navigation",
  },
  "ui.projection.chats": {
    title: "Chats view",
    keywords: ["chats", "conversations", "messages", "agents"],
    default: { library: "hugeicons", name: "BubbleChatIcon" },
    hasActiveState: true,
    group: "navigation",
  },
  "ui.tree.collapsed": {
    title: "Collapsed tree item",
    keywords: ["collapsed", "expand", "chevron", "disclosure"],
    default: { library: "hugeicons", name: "ChevronRightIcon" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.tree.expanded": {
    title: "Expanded tree item",
    keywords: ["expanded", "collapse", "chevron", "disclosure"],
    default: { library: "hugeicons", name: "ChevronDownIcon" },
    hasActiveState: false,
    group: "navigation",
  },
  "ui.representation.page": {
    title: "Page representation",
    keywords: ["page", "document", "rendered"],
    default: "nido.page",
    hasActiveState: true,
    group: "viewer",
  },
  "ui.representation.collection": {
    title: "Collection representation",
    keywords: ["collection", "table", "views", "items"],
    default: { library: "hugeicons", name: "PanelsTopLeftIcon" },
    hasActiveState: true,
    group: "viewer",
  },
  "ui.representation.preview": {
    title: "Preview representation",
    keywords: ["preview", "view", "eye"],
    default: { library: "solar", name: "eye" },
    hasActiveState: true,
    group: "viewer",
  },
  "ui.representation.contents": {
    title: "Contents representation",
    keywords: ["contents", "browse", "folder", "inspect"],
    default: { library: "lucide", name: "FolderSearch2" },
    hasActiveState: true,
    group: "viewer",
  },
  "ui.representation.source": {
    title: "Source representation",
    keywords: ["source", "code", "raw", "markdown"],
    default: { library: "hugeicons", name: "SourceCodeIcon" },
    hasActiveState: true,
    group: "viewer",
  },
  "ui.save.saved": {
    title: "Saved",
    keywords: ["saved", "cloud", "check", "done"],
    default: { library: "hugeicons", name: "CloudCheckIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.save.saving": {
    title: "Saving",
    keywords: ["saving", "cloud", "upload", "sync"],
    default: { library: "hugeicons", name: "CloudUploadIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.save.not-saved": {
    title: "Not saved",
    keywords: ["not saved", "cloud", "off", "error"],
    default: { library: "hugeicons", name: "CloudOffIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.copy-link": {
    title: "Copy link",
    keywords: ["copy", "link", "url", "clipboard"],
    default: { library: "hugeicons", name: "Link01Icon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.copy-contents": {
    title: "Copy contents",
    keywords: ["copy", "contents", "formatting", "markdown", "clipboard"],
    default: { library: "hugeicons", name: "Copy01Icon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.copy-plain-text": {
    title: "Copy as plain text",
    keywords: ["copy", "plain", "text", "words", "clipboard"],
    default: { library: "hugeicons", name: "TextIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.copy": {
    title: "Copy",
    keywords: ["copy", "clipboard", "duplicate"],
    default: { library: "hugeicons", name: "Copy01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.action.show-more": {
    title: "Show more",
    description: "Expands a long code block or opens More models in the agent menu.",
    keywords: ["show more", "expand", "chevron", "more"],
    default: { library: "hugeicons", name: "ChevronDownIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.action.show-less": {
    title: "Show less",
    description:
      "Folds a long code block to its first lines or closes More models in the agent menu.",
    keywords: ["show less", "collapse", "chevron", "less"],
    default: { library: "hugeicons", name: "ChevronUpIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.action.favorite": {
    title: "Favorite",
    keywords: ["favorite", "star", "bookmark", "pin"],
    default: { library: "solar", name: "star" },
    hasActiveState: true,
    group: "viewer",
  },
  "ui.action.share": {
    title: "Share",
    keywords: ["share", "send", "export"],
    default: { library: "solar", name: "share" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.history": {
    title: "Version history",
    keywords: ["history", "versions", "clock", "restore"],
    default: { library: "solar", name: "history" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.more": {
    title: "More actions",
    keywords: ["more", "actions", "menu", "dots", "ellipsis"],
    default: { library: "solar", name: "menu-dots" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.details": {
    title: "View details",
    keywords: ["details", "info", "information", "properties"],
    default: { library: "solar", name: "info-circle" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.rename": {
    title: "Rename",
    keywords: ["rename", "name", "edit", "pen"],
    default: { library: "solar", name: "pen" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.download": {
    title: "Download",
    keywords: ["download", "save", "export"],
    default: { library: "solar", name: "download-minimalistic" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.add": {
    title: "Add",
    keywords: ["add", "new", "plus", "create", "upload"],
    default: { library: "lucide", name: "Plus" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.upload-files": {
    title: "Upload files",
    keywords: ["upload", "files", "add", "import"],
    default: { library: "solar", name: "upload-minimalistic" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.upload-folder": {
    title: "Upload folder",
    keywords: ["upload", "folder", "add", "import"],
    default: { library: "solar", name: "folder-up" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.move": {
    title: "Move",
    keywords: ["move", "folder", "relocate", "transfer"],
    default: { library: "solar", name: "move-to-folder" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.open": {
    title: "Open",
    keywords: ["open", "go", "follow", "arrow"],
    default: { library: "hugeicons", name: "ArrowRight02Icon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.open-new-tab": {
    title: "Open in new tab",
    keywords: ["open", "new", "tab", "window", "external"],
    default: { library: "solar", name: "square-top-down" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.move-to-trash": {
    title: "Move to trash",
    keywords: ["trash", "bin", "remove", "delete", "garbage"],
    default: { library: "solar", name: "trash-bin-minimalistic" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.restore": {
    title: "Restore from trash",
    keywords: ["restore", "undo", "back", "return", "trash"],
    default: { library: "solar", name: "undo-left-round" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.action.delete": {
    title: "Delete",
    keywords: ["delete", "permanently", "remove", "erase", "x"],
    default: { library: "hugeicons", name: "Cancel01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.action.remove-link": {
    title: "Remove link",
    keywords: ["remove", "link", "unlink", "break"],
    default: { library: "hugeicons", name: "Unlink01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.status.done": {
    title: "Successful action",
    keywords: ["done", "check", "checkmark", "success", "added"],
    default: "ui.state.checked",
    hasActiveState: false,
    group: "viewer",
  },
  "ui.status.error": {
    title: "An error, such as a save that failed",
    keywords: ["error", "failed", "alert", "danger", "problem"],
    default: { library: "solar", name: "danger-circle" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.action.close": {
    title: "Close a tab, dialog, or panel",
    keywords: ["close", "dismiss", "cancel", "x"],
    default: { library: "hugeicons", name: "Cancel01Icon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.zoom.out": {
    title: "Zoom out",
    keywords: ["zoom", "out", "minus", "smaller", "shrink"],
    default: { library: "hugeicons", name: "MinusSignIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.zoom.in": {
    title: "Zoom in",
    keywords: ["zoom", "in", "plus", "larger", "enlarge"],
    default: { library: "hugeicons", name: "PlusSignIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.media.play": {
    title: "Play",
    keywords: ["play", "start", "resume", "media"],
    default: { library: "hugeicons", name: "PlayIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.media.pause": {
    title: "Pause",
    keywords: ["pause", "stop", "media"],
    default: { library: "hugeicons", name: "PauseIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.media.mute": {
    title: "Mute",
    keywords: ["mute", "sound", "volume", "off", "silent"],
    default: { library: "hugeicons", name: "VolumeOffIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.media.unmute": {
    title: "Unmute",
    keywords: ["unmute", "sound", "volume", "on", "speaker"],
    default: { library: "hugeicons", name: "VolumeHighIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.media.captions": {
    title: "Captions",
    keywords: ["captions", "subtitles", "cc", "text"],
    default: { library: "hugeicons", name: "ClosedCaptionIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.media.full-screen": {
    title: "Full screen",
    keywords: ["full screen", "fullscreen", "expand", "maximize"],
    default: { library: "hugeicons", name: "FullScreenIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.media.exit-full-screen": {
    title: "Exit full screen",
    keywords: ["exit", "full screen", "fullscreen", "shrink", "minimize"],
    default: { library: "hugeicons", name: "MinimizeScreenIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.media.picture-in-picture": {
    title: "Picture in picture",
    keywords: ["picture in picture", "pip", "mini player", "window"],
    default: { library: "hugeicons", name: "PictureInPictureOnIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.media.loop": {
    title: "Loop",
    keywords: ["loop", "repeat", "again"],
    default: { library: "hugeicons", name: "RepeatIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.media.playback-speed": {
    title: "Playback speed",
    keywords: ["playback speed", "speed", "rate", "faster", "slower"],
    default: { library: "hugeicons", name: "DashboardSpeed01Icon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.viewer.more": {
    title: "More controls",
    description: "The menu at the end of preview controls.",
    keywords: ["more", "controls", "menu", "dots", "ellipsis"],
    default: "ui.action.more",
    hasActiveState: false,
    group: "viewer",
  },
  "ui.viewer.page.previous": {
    title: "Go to previous page",
    keywords: ["previous", "page", "up", "back", "chevron"],
    default: { library: "hugeicons", name: "ChevronUpIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.viewer.page.next": {
    title: "Go to next page",
    keywords: ["next", "page", "down", "forward", "chevron"],
    default: { library: "hugeicons", name: "ChevronDownIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.viewer.search": {
    title: "Search a PDF",
    keywords: ["search", "find", "magnifier", "text"],
    default: "ui.search",
    hasActiveState: false,
    group: "viewer",
  },
  "ui.viewer.thumbnails": {
    title: "Show thumbnails",
    keywords: ["thumbnails", "pages", "sidebar", "panel"],
    default: { library: "hugeicons", name: "LayoutLeftIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.viewer.download": {
    title: "Download",
    keywords: ["download", "save", "arrow", "tray"],
    default: { library: "hugeicons", name: "Download04Icon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.find.previous": {
    title: "Find previous",
    keywords: ["previous", "match", "up", "chevron"],
    default: { library: "hugeicons", name: "ChevronUpIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.find.next": {
    title: "Find next",
    keywords: ["next", "match", "down", "chevron"],
    default: { library: "hugeicons", name: "ChevronDownIcon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.find.close": {
    title: "Close search",
    keywords: ["close", "search", "dismiss", "x"],
    default: "ui.action.close",
    hasActiveState: false,
    group: "viewer",
  },
  "ui.options.settings": {
    title: "Options menu",
    keywords: ["options", "settings", "sliders", "filter"],
    default: { library: "hugeicons", name: "Settings05Icon" },
    hasActiveState: false,
    group: "viewer",
  },
  "ui.list.filter": {
    title: "Filter a list",
    keywords: ["filter", "funnel", "narrow", "list"],
    default: { library: "hugeicons", name: "FilterIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.layout.grid": {
    title: "Grid layout",
    keywords: ["grid", "tiles", "cards", "layout"],
    default: { library: "hugeicons", name: "GridViewIcon" },
    hasActiveState: true,
    group: "controls",
  },
  "ui.layout.table": {
    title: "Table layout",
    keywords: ["table", "rows", "columns", "layout"],
    default: { library: "hugeicons", name: "PanelsTopLeftIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.layout.board": {
    title: "Board layout",
    keywords: ["board", "kanban", "columns", "cards", "layout"],
    default: { library: "hugeicons", name: "KanbanIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.layout.calendar": {
    title: "Calendar layout",
    keywords: ["calendar", "month", "dates", "layout"],
    default: { library: "hugeicons", name: "Calendar03Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.layout.timeline": {
    title: "Timeline layout",
    keywords: ["timeline", "dates", "bars", "layout"],
    default: { library: "hugeicons", name: "ChartNoAxesGanttIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.layout.list": {
    title: "List layout",
    keywords: ["list", "rows", "lines", "layout"],
    default: { library: "solar", name: "list" },
    hasActiveState: true,
    group: "controls",
  },
  "ui.sort.ascending": {
    title: "Sorted ascending",
    keywords: ["sort", "ascending", "up", "arrow"],
    default: { library: "hugeicons", name: "ArrowUp02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.sort.descending": {
    title: "Sorted descending",
    keywords: ["sort", "descending", "down", "arrow"],
    default: { library: "hugeicons", name: "ArrowDown02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.order.move-up": {
    title: "Move up in a list",
    keywords: ["move", "up", "order", "arrow"],
    default: { library: "hugeicons", name: "ArrowUp02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.order.move-down": {
    title: "Move down in a list",
    keywords: ["move", "down", "order", "arrow"],
    default: { library: "hugeicons", name: "ArrowDown02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.order.restore-defaults": {
    title: "Restore the default order",
    keywords: ["restore", "defaults", "reset", "order", "undo"],
    default: { library: "hugeicons", name: "UndoIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.item.more": {
    title: "More actions for an item",
    keywords: ["more", "actions", "menu", "dots", "vertical"],
    default: { library: "solar", name: "menu-dots-vertical" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.send": {
    title: "Send message",
    keywords: ["send", "message", "submit", "arrow", "up"],
    default: { library: "hugeicons", name: "ArrowUp02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.stop": {
    title: "Stop reply",
    keywords: ["stop", "reply", "cancel", "square"],
    // A filled square, which reads as Stop at the send button's small size.
    default: { library: "solar", name: "stop", inactive: "bold" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.dictate": {
    title: "Dictate message",
    keywords: ["dictate", "microphone", "mic", "voice", "speech"],
    default: { library: "hugeicons", name: "Mic01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.speech.accuracy": {
    title: "Speech model accuracy",
    keywords: ["accuracy", "errors", "speech"],
    default: { library: "hugeicons", name: "Target02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.speech.languages": {
    title: "Speech model languages",
    keywords: ["languages", "speech"],
    default: { library: "hugeicons", name: "LanguageCircleIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.mode": {
    title: "Permission mode",
    keywords: ["permission", "mode", "agent", "shield"],
    default: { library: "hugeicons", name: "Shield01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.mode.risky": {
    title: "Risky permission mode",
    keywords: ["permission", "mode", "bypass", "warning", "shield"],
    default: { library: "hugeicons", name: "ShieldAlertIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.retry": {
    title: "Retry reply",
    keywords: ["retry", "again", "refresh", "reply", "arrow"],
    default: { library: "hugeicons", name: "RefreshIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.waiting": {
    title: "Message waiting",
    keywords: ["waiting", "message", "queue", "clock", "time"],
    default: { library: "hugeicons", name: "Clock01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.latest": {
    title: "Go to latest message",
    keywords: ["latest", "newest", "message", "bottom", "down", "chevron"],
    default: { library: "hugeicons", name: "ChevronDownIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.request": {
    title: "Permission request",
    keywords: ["permission", "request", "ask", "shield", "allow"],
    default: { library: "hugeicons", name: "SecurityIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.allowed": {
    title: "Allowed request",
    keywords: ["allowed", "permission", "record", "shield", "check"],
    default: { library: "hugeicons", name: "ShieldCheckIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.denied": {
    title: "Denied request",
    keywords: ["denied", "permission", "record", "cancel", "circle"],
    default: { library: "hugeicons", name: "CancelCircleIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.step.read": {
    title: "Chat step: read a file",
    keywords: ["step", "read", "file", "view", "eye"],
    default: { library: "hugeicons", name: "ViewIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.step.edit": {
    title: "Chat step: edit a file",
    keywords: ["step", "edit", "file", "write", "pencil"],
    default: { library: "hugeicons", name: "PencilEdit02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.step.search": {
    title: "Chat step: search",
    keywords: ["step", "search", "find", "grep", "magnifier"],
    default: { library: "hugeicons", name: "Search01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.step.run": {
    title: "Chat step: run a command",
    keywords: ["step", "run", "command", "terminal", "shell"],
    default: { library: "hugeicons", name: "ComputerTerminal01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.step.fetch": {
    title: "Chat step: fetch a web page",
    keywords: ["step", "fetch", "web", "page", "globe"],
    default: { library: "hugeicons", name: "Globe02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.step.think": {
    title: "Chat step: think",
    keywords: ["step", "think", "thought", "idea", "bulb"],
    default: { library: "hugeicons", name: "BulbIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.step.other": {
    title: "Chat step: other tool",
    keywords: ["step", "tool", "other", "wrench"],
    default: { library: "hugeicons", name: "Wrench01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.step.done": {
    title: "Chat step done",
    keywords: ["step", "done", "finished", "check", "tick"],
    default: { library: "hugeicons", name: "Tick02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.step.failed": {
    title: "Chat step failed",
    keywords: ["step", "failed", "error", "cross", "x"],
    default: { library: "hugeicons", name: "Cancel01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.step.stopped": {
    title: "Chat step stopped",
    keywords: ["step", "stopped", "stop", "cancelled", "square"],
    default: { library: "hugeicons", name: "StopCircleIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.todo.done": {
    title: "Chat to-do done",
    keywords: ["to-do", "todo", "plan", "done", "completed", "check", "tick"],
    default: { library: "hugeicons", name: "Tick02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.todo.pending": {
    title: "Chat to-do still to do",
    keywords: ["to-do", "todo", "plan", "pending", "next", "circle"],
    default: { library: "hugeicons", name: "CircleIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.todo.open": {
    title: "Open chat to-do list",
    keywords: ["to-do", "todo", "plan", "open", "fold", "chevron", "expand"],
    default: { library: "hugeicons", name: "ChevronDownIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.chats.step.open": {
    title: "Open chat step",
    keywords: ["step", "open", "details", "chevron", "expand"],
    default: { library: "hugeicons", name: "ChevronRightIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.state.checked": {
    title: "All checkmarks",
    keywords: ["check", "checkmark", "tick", "selected", "done"],
    // A checkmark only shows when selected, so it always uses the heavier Bold artwork.
    default: { library: "solar", name: "check", inactive: "bold" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.menu.checked": {
    title: "Menu checkmark",
    keywords: ["check", "checkmark", "tick", "menu"],
    default: "ui.state.checked",
    hasActiveState: false,
    group: "controls",
  },
  "ui.select.selected": {
    title: "Selected option checkmark",
    keywords: ["check", "checkmark", "tick", "selected", "option"],
    default: "ui.state.checked",
    hasActiveState: false,
    group: "controls",
  },
  "ui.checkbox.checked": {
    title: "Checkbox checkmark",
    keywords: ["check", "checkmark", "tick", "checkbox", "checklist"],
    default: "ui.state.checked",
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.change-kind": {
    title: "Property type",
    keywords: ["change", "kind", "type", "replace", "convert"],
    default: { library: "hugeicons", name: "ReplaceIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.hidden": {
    title: "Hidden property",
    keywords: ["hidden", "hide", "eye", "off"],
    default: { library: "hugeicons", name: "ViewOffSlashIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.title": {
    title: "Title property",
    keywords: ["title", "name", "text"],
    default: { library: "hugeicons", name: "TextSquareIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.text": {
    title: "Text property",
    keywords: ["text", "notes", "lines"],
    default: { library: "hugeicons", name: "TextAlignLeftIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.number": {
    title: "Number property",
    keywords: ["number", "hash", "amount", "count"],
    default: { library: "hugeicons", name: "HashtagIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.checkbox": {
    title: "Checkbox property",
    keywords: ["checkbox", "tick", "yes", "no"],
    default: { library: "hugeicons", name: "CheckmarkSquare02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.date": {
    title: "Date property",
    keywords: ["date", "calendar", "day"],
    default: { library: "hugeicons", name: "Calendar03Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.date-time": {
    title: "Date and time property",
    keywords: ["date", "time", "clock"],
    default: { library: "hugeicons", name: "Clock01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.date-range": {
    title: "Date range property",
    keywords: ["date", "range", "from", "to"],
    default: { library: "hugeicons", name: "CalendarRangeIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.single-choice": {
    title: "Single-choice property",
    keywords: ["choice", "select", "option"],
    default: { library: "hugeicons", name: "CircleArrowDown01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.multi-choice": {
    title: "Multi-choice property",
    keywords: ["choices", "tags", "list"],
    default: { library: "hugeicons", name: "LeftToRightListBulletIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.status": {
    title: "Status property",
    keywords: ["status", "progress", "half"],
    default: { library: "hugeicons", name: "Progress03Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.url": {
    title: "Link property",
    keywords: ["link", "url", "web"],
    default: { library: "hugeicons", name: "Link01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.email": {
    title: "Email property",
    keywords: ["email", "mail"],
    default: { library: "hugeicons", name: "Mail01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.property.phone": {
    title: "Phone property",
    keywords: ["phone", "call"],
    default: { library: "hugeicons", name: "CallIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.menu.radio": {
    title: "Selected menu radio option",
    keywords: ["radio", "option", "dot", "selected"],
    default: { library: "lucide", name: "CircleDot" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.menu.submenu": {
    title: "Open submenu",
    keywords: ["submenu", "chevron", "open", "nested"],
    default: { library: "hugeicons", name: "ChevronRightIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.dropdown.indicator": {
    title: "Dropdown indicator",
    keywords: ["dropdown", "chevron", "select", "open"],
    default: { library: "hugeicons", name: "ChevronDownIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.scroll.up": {
    title: "Scroll up",
    keywords: ["scroll", "up", "chevron"],
    default: { library: "hugeicons", name: "ChevronUpIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.scroll.down": {
    title: "Scroll down",
    keywords: ["scroll", "down", "chevron"],
    default: { library: "hugeicons", name: "ChevronDownIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "nido.nest": {
    title: "Nido Nest",
    description: "Used when a Nest has no icon of its own.",
    keywords: ["nest", "home", "space", "vault"],
    default: { library: "solar", name: "home" },
    hasActiveState: true,
    group: "content",
  },
  "nido.link.web": {
    title: "Web link",
    keywords: ["web", "link", "url", "globe", "internet"],
    default: { library: "hugeicons", name: "Globe02Icon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.link.heading": {
    title: "Link to a heading",
    keywords: ["heading", "link", "anchor", "section"],
    default: { library: "hugeicons", name: "HeadingIcon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.link.broken": {
    title: "Broken link",
    keywords: ["broken", "link", "warning", "danger", "error"],
    default: { library: "solar", name: "danger-triangle" },
    hasActiveState: false,
    group: "content",
  },
  "nido.page": {
    title: "Page",
    keywords: ["page", "document", "note", "file"],
    default: { library: "hugeicons", name: "File02Icon" },
    hasActiveState: true,
    group: "content",
  },
  "nido.file": {
    title: "File",
    description:
      "Only changes the icon for New file in menus. Files in lists use the file icon pack.",
    keywords: ["file", "document", "blank", "empty"],
    default: { library: "hugeicons", name: "FileEmpty01Icon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.project": {
    title: "Project",
    keywords: ["project", "workspace", "board", "folder"],
    default: { library: "lucide", name: "FolderKanban" },
    hasActiveState: true,
    group: "content",
  },
  "nido.repository": {
    title: "Repository",
    keywords: ["repository", "repo", "git", "code"],
    default: { library: "lucide", name: "FolderGit2" },
    hasActiveState: true,
    group: "content",
  },
  "nido.reference": {
    title: "Reference or link",
    keywords: ["reference", "link", "url", "bookmark"],
    default: { library: "hugeicons", name: "Link01Icon" },
    hasActiveState: true,
    group: "content",
  },
  "nido.container.collapsed": {
    title: "Folder, collapsed",
    description:
      "Changes the icon for New folder in menus. Collapsed folders in lists also use this icon when the file icon pack has no folder icon.",
    keywords: ["folder", "directory", "container", "closed"],
    default: { library: "lucide", name: "Folder" },
    hasActiveState: true,
    group: "content",
  },
  "nido.container.expanded": {
    title: "Folder, expanded",
    description: "Used when the file icon pack has no folder icon.",
    keywords: ["folder", "directory", "container", "open"],
    default: { library: "lucide", name: "FolderOpen" },
    hasActiveState: true,
    group: "content",
  },
  "nido.block.text": {
    title: "Text block",
    keywords: ["text", "paragraph", "plain", "body"],
    default: { library: "hugeicons", name: "ParagraphIcon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.headings": {
    title: "Headings",
    keywords: ["heading", "headings", "title", "section"],
    default: { library: "hugeicons", name: "HeadingIcon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.heading.one": {
    title: "Heading 1",
    keywords: ["heading", "h1", "title", "section"],
    default: { library: "hugeicons", name: "Heading01Icon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.heading.two": {
    title: "Heading 2",
    keywords: ["heading", "h2", "title", "section"],
    default: { library: "hugeicons", name: "Heading02Icon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.heading.three": {
    title: "Heading 3",
    keywords: ["heading", "h3", "title", "section"],
    default: { library: "hugeicons", name: "Heading03Icon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.heading.four": {
    title: "Heading 4",
    keywords: ["heading", "h4", "title", "section"],
    default: { library: "hugeicons", name: "Heading04Icon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.heading.five": {
    title: "Heading 5",
    keywords: ["heading", "h5", "title", "section"],
    default: { library: "hugeicons", name: "Heading05Icon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.heading.six": {
    title: "Heading 6",
    keywords: ["heading", "h6", "title", "section"],
    default: { library: "hugeicons", name: "Heading06Icon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.bulleted-list": {
    title: "Bulleted list",
    keywords: ["bullet", "bulleted", "list", "unordered"],
    default: { library: "hugeicons", name: "LeftToRightListBulletIcon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.numbered-list": {
    title: "Numbered list",
    keywords: ["number", "numbered", "list", "ordered"],
    default: { library: "hugeicons", name: "LeftToRightListNumberIcon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.to-do": {
    title: "To-do list",
    keywords: ["to-do", "todo", "task", "checklist"],
    default: { library: "hugeicons", name: "CheckListIcon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.quote": {
    title: "Quote",
    keywords: ["quote", "blockquote", "citation"],
    default: { library: "hugeicons", name: "QuoteDownIcon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.code-block": {
    title: "Code block",
    keywords: ["code", "block", "source", "snippet"],
    default: { library: "hugeicons", name: "CodeSquareIcon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.table": {
    title: "Table",
    keywords: ["table", "grid", "rows", "columns"],
    default: { library: "hugeicons", name: "TableIcon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.callout": {
    title: "Callout",
    keywords: ["callout", "note", "tip", "warning", "sticky note"],
    default: { library: "hugeicons", name: "StickyNote02Icon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.divider": {
    title: "Divider",
    keywords: ["divider", "rule", "line", "separator"],
    default: { library: "hugeicons", name: "SolidLine01Icon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.block.checklist": {
    title: "Page checklist item",
    keywords: ["checklist", "todo", "task", "checkbox"],
    default: { library: "solar", name: "check-square" },
    hasActiveState: false,
    group: "content",
  },
  "nido.style.bold": {
    title: "Bold",
    keywords: ["bold", "strong", "style", "format"],
    default: { library: "hugeicons", name: "TextBoldIcon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.style.italic": {
    title: "Italic",
    keywords: ["italic", "emphasis", "style", "format"],
    default: { library: "hugeicons", name: "TextItalicIcon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.style.underline": {
    title: "Underline",
    keywords: ["underline", "style", "format"],
    default: { library: "hugeicons", name: "TextUnderlineIcon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.style.strikethrough": {
    title: "Strikethrough",
    keywords: ["strikethrough", "strike", "style", "format"],
    default: { library: "hugeicons", name: "TextStrikethroughIcon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.style.code": {
    title: "Inline code",
    keywords: ["code", "inline", "monospace", "style"],
    default: { library: "hugeicons", name: "SourceCodeIcon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.style.link": {
    title: "Link",
    keywords: ["link", "url", "address", "style"],
    default: { library: "hugeicons", name: "Link01Icon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.edit.undo": {
    title: "Undo",
    keywords: ["undo", "back", "revert", "edit"],
    default: { library: "hugeicons", name: "Undo03Icon" },
    hasActiveState: false,
    group: "content",
  },
  "nido.edit.redo": {
    title: "Redo",
    keywords: ["redo", "again", "forward", "edit"],
    default: { library: "hugeicons", name: "Redo03Icon" },
    hasActiveState: false,
    group: "content",
  },
  "ui.block.handle": {
    title: "Block handle",
    keywords: ["block", "handle", "grip", "menu"],
    default: { library: "hugeicons", name: "DragDropVerticalIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.block.turn-into": {
    title: "Change block type",
    keywords: ["block", "turn into", "change", "type"],
    default: { library: "hugeicons", name: "RepeatIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.block.move-up": {
    title: "Move block up",
    keywords: ["block", "move", "up"],
    default: { library: "hugeicons", name: "ArrowUp02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.block.move-down": {
    title: "Move block down",
    keywords: ["block", "move", "down"],
    default: { library: "hugeicons", name: "ArrowDown02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.block.duplicate": {
    title: "Duplicate block",
    keywords: ["block", "duplicate", "copy"],
    default: { library: "hugeicons", name: "CopyPlusIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.block.delete": {
    title: "Delete block",
    keywords: ["block", "delete", "remove", "trash"],
    default: { library: "hugeicons", name: "Delete02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.row.handle": {
    title: "Table row handle",
    keywords: ["table", "row", "handle", "grip", "menu"],
    default: { library: "hugeicons", name: "DragDropVerticalIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.row": {
    title: "Table row",
    keywords: ["table", "row", "actions", "submenu"],
    default: { library: "hugeicons", name: "Layout3RowIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.row.insert-above": {
    title: "Insert row above",
    keywords: ["table", "row", "insert", "add", "above"],
    default: { library: "hugeicons", name: "InsertRowUpIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.row.insert-below": {
    title: "Insert row below",
    keywords: ["table", "row", "insert", "add", "below"],
    default: { library: "hugeicons", name: "InsertRowDownIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.row.move-up": {
    title: "Move row up",
    keywords: ["table", "row", "move", "up"],
    default: { library: "hugeicons", name: "ArrowUp02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.row.move-down": {
    title: "Move row down",
    keywords: ["table", "row", "move", "down"],
    default: { library: "hugeicons", name: "ArrowDown02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.row.duplicate": {
    title: "Duplicate row",
    keywords: ["table", "row", "duplicate", "copy"],
    default: { library: "hugeicons", name: "Copy01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.row.clear": {
    title: "Clear row",
    keywords: ["table", "row", "clear", "empty", "erase"],
    default: { library: "hugeicons", name: "EraserIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.row.delete": {
    title: "Delete row",
    keywords: ["table", "row", "delete", "remove"],
    default: { library: "hugeicons", name: "DeleteRowIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.cell.clear": {
    title: "Clear cells",
    keywords: ["table", "cell", "clear", "empty", "erase"],
    default: { library: "hugeicons", name: "EraserIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.delete": {
    title: "Delete table",
    keywords: ["table", "delete", "remove", "trash"],
    default: { library: "hugeicons", name: "Delete02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.column.handle": {
    title: "Table column handle",
    keywords: ["table", "column", "handle", "grip", "menu"],
    default: { library: "hugeicons", name: "DragDropHorizontalIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.column": {
    title: "Table column",
    keywords: ["table", "column", "actions", "submenu"],
    default: { library: "hugeicons", name: "Layout3ColumnIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.column.insert-left": {
    title: "Insert column left",
    keywords: ["table", "column", "insert", "add", "left"],
    default: { library: "hugeicons", name: "InsertColumnLeftIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.column.insert-right": {
    title: "Insert column right",
    keywords: ["table", "column", "insert", "add", "right"],
    default: { library: "hugeicons", name: "InsertColumnRightIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.column.move-left": {
    title: "Move column left",
    keywords: ["table", "column", "move", "left"],
    default: { library: "hugeicons", name: "ArrowLeft02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.column.move-right": {
    title: "Move column right",
    keywords: ["table", "column", "move", "right"],
    default: { library: "hugeicons", name: "ArrowRight02Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.column.align-left": {
    title: "Align column left",
    keywords: ["table", "column", "align", "left", "alignment"],
    default: { library: "hugeicons", name: "TextAlignLeftIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.column.align-center": {
    title: "Align column center",
    keywords: ["table", "column", "align", "center", "alignment"],
    default: { library: "hugeicons", name: "TextAlignCenterIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.column.align-right": {
    title: "Align column right",
    keywords: ["table", "column", "align", "right", "alignment"],
    default: { library: "hugeicons", name: "TextAlignRightIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.column.duplicate": {
    title: "Duplicate column",
    keywords: ["table", "column", "duplicate", "copy"],
    default: { library: "hugeicons", name: "Copy01Icon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.column.clear": {
    title: "Clear column",
    keywords: ["table", "column", "clear", "empty", "erase"],
    default: { library: "hugeicons", name: "EraserIcon" },
    hasActiveState: false,
    group: "controls",
  },
  "ui.table.column.delete": {
    title: "Delete column",
    keywords: ["table", "column", "delete", "remove"],
    default: { library: "hugeicons", name: "DeleteColumnIcon" },
    hasActiveState: false,
    group: "controls",
  },
});

export type IconRoleId = keyof typeof ICON_ROLES;

export function isIconRoleId(id: string): id is IconRoleId {
  return Object.hasOwn(ICON_ROLES, id);
}

export const ICON_ROLE_IDS: readonly IconRoleId[] = Object.keys(ICON_ROLES).filter(isIconRoleId);

/** A partial role → artwork table, such as an icon theme or the user's overrides. */
export type IconRoleLayer = Partial<Record<IconRoleId, IconRoleSource>>;

/** The role followed by the roles it inherits from, and the artwork the chain ends in. */
export function getIconRoleChain(role: IconRoleId): {
  chain: IconRoleId[];
  defaultSource: IconRoleSource;
} {
  const chain: IconRoleId[] = [role];
  let fallback: IconRoleId | IconRoleSource = ICON_ROLES[role].default;
  while (typeof fallback === "string") {
    if (chain.includes(fallback)) {
      throw new Error(
        `Icon role ${role} has a cyclic default: ${[...chain, fallback].join(" → ")}`,
      );
    }
    chain.push(fallback);
    fallback = ICON_ROLES[fallback].default;
  }
  return { chain, defaultSource: fallback };
}

/**
 * Resolves a role through `layers` in precedence order (user overrides before the icon theme).
 * A layer defining any role in the chain wins over every lower layer, so overriding a parent
 * also changes children that a lower layer defines. Without a match, the chain's default applies.
 */
export function resolveIconRole(
  role: IconRoleId,
  layers: readonly IconRoleLayer[] = [],
): IconRoleSource {
  const { chain, defaultSource } = getIconRoleChain(role);
  for (const layer of layers) {
    for (const chainRole of chain) {
      const source = layer[chainRole];
      if (source) return source;
    }
  }
  return defaultSource;
}
