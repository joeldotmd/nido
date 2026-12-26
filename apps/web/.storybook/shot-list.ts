/**
 * The stories `bun run shots` takes pictures of, in Light and Dark. A PR that should change nothing on
 * screen compares two runs of this list (`bun run shots:compare`), so keep it to stories that draw the
 * same picture every time: no story whose play function closes what it opened, or that shows something
 * for a moment, such as "Copied".
 */
import type { Size, StyleTemplate } from "@nido/ui/style-templates";

/** Page sizes, in CSS pixels. Desktop and Phone match the Storybook viewports in `preview.tsx`. */
export const shotSizes = {
  component: { width: 800, height: 600 },
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
} as const;

export type ShotSize = keyof typeof shotSizes;

export type Shot = {
  /** The story's id, as in its Storybook address (`?path=/story/<id>`). */
  story: string;
  /** The picture's name, when the same story is in the list twice. The story's id otherwise. */
  name?: string;
  /** `component` unless set. */
  size?: ShotSize;
  /** A Playwright selector to click once the story has finished, to open a menu or dialog. */
  click?: string;
  /** Right-click instead, for a context menu. */
  rightClick?: boolean;
  /** A Playwright selector to move the pointer over, to show a tooltip or keep a toast. */
  hover?: string;
  /** A Playwright selector that must be visible before the picture is taken. */
  waitFor?: string;
  /** The style template, through Storybook's Style switch. Luma, the default, unless set. */
  template?: StyleTemplate;
  /** Appearance → Size, through Storybook's Size switch. Normal, the default, unless set. */
  sizeSetting?: Size;
};

/** The basic components, and their menus, dialogs, tooltip and toast opened. */
const basicComponents: Shot[] = [
  { story: "ui-button--variants" },
  { story: "ui-button--sizes" },
  { story: "ui-button--disabled" },
  { story: "ui-input--default" },
  { story: "ui-input--filled" },
  { story: "ui-input--invalid" },
  { story: "ui-input--disabled" },
  { story: "ui-textarea--default" },
  { story: "ui-label--with-control" },
  { story: "ui-checkbox--unchecked" },
  { story: "ui-checkbox--checked" },
  { story: "ui-switch--off" },
  { story: "ui-switch--on" },
  { story: "ui-radiogroup--default" },
  { story: "ui-select--default" },
  { story: "ui-alert--default" },
  { story: "ui-alert--destructive" },
  { story: "ui-alert--warning" },
  { story: "ui-card--default" },
  { story: "ui-table--default" },
  { story: "ui-skeleton--default" },
  { story: "ui-collapsible--default" },
  { story: "ui-activitybar--default" },
  { story: "nido-apptabs--default" },
  { story: "ui-sidepanel--right", size: "desktop" },
  { story: "ui-sidepanel--left", size: "desktop" },

  // Open menus, select, dialogs, tooltip and toast
  {
    story: "ui-dropdownmenu--default",
    name: "ui-dropdownmenu--open",
    click: 'role=button[name="Open menu"]',
    waitFor: "role=menu",
  },
  {
    story: "ui-contextmenu--default",
    name: "ui-contextmenu--open",
    click: "text=Right-click here",
    rightClick: true,
    waitFor: "role=menu",
  },
  {
    story: "ui-select--default",
    name: "ui-select--open",
    click: "role=combobox",
    waitFor: "role=listbox",
  },
  {
    story: "ui-dialog--default",
    name: "ui-dialog--open",
    click: 'role=button[name="Open dialog"]',
    waitFor: "role=dialog",
  },
  {
    story: "ui-sheet--default",
    name: "ui-sheet--open",
    size: "desktop",
    click: 'role=button[name="Open panel"]',
    waitFor: "role=dialog",
  },
  {
    story: "ui-tooltip--default",
    name: "ui-tooltip--open",
    hover: 'role=button[name="Hover or focus"]',
    waitFor: "role=tooltip",
  },
  // The pointer over the toast keeps it from going.
  {
    story: "ui-toast--default",
    name: "ui-toast--open",
    click: 'role=button[name="Show toast"]',
    hover: "role=dialog",
    waitFor: "role=dialog",
  },
  {
    story: "nido-contentstable--more-actions",
    name: "nido-contentstable--more-actions-open",
    size: "desktop",
    click: 'role=button[name="More actions for samples"]',
    waitFor: "role=menu",
  },
];

export const shotList: Shot[] = [
  ...basicComponents,
  // The same in Rhea, the second style template.
  ...basicComponents.map((shot) => ({ ...shot, template: "rhea" as const })),
  // And in Vega, Nova, Maia, Mira and Lyra, the others.
  ...basicComponents.map((shot) => ({ ...shot, template: "vega" as const })),
  ...basicComponents.map((shot) => ({ ...shot, template: "nova" as const })),
  ...basicComponents.map((shot) => ({ ...shot, template: "maia" as const })),
  ...basicComponents.map((shot) => ({ ...shot, template: "mira" as const })),
  ...basicComponents.map((shot) => ({ ...shot, template: "lyra" as const })),

  // The whole app
  { story: "nido-workspaceshell--nest-top", size: "desktop" },
  { story: "nido-workspaceshell--open-folder", size: "desktop" },
  { story: "nido-workspaceshell--item-details", size: "desktop" },
  { story: "nido-workspaceshell--projects", size: "desktop" },
  { story: "nido-workspaceshell--sidebar-collapsed", size: "desktop" },
  { story: "nido-workspaceshell--no-tabs", size: "desktop" },
  { story: "nido-workspaceshell--not-found", size: "desktop" },
  { story: "nido-workspaceshell--chat-asking", size: "desktop" },
  { story: "nido-workspaceshell--chat-answered", size: "desktop" },
  { story: "nido-workspaceshell--chat-steps", size: "desktop" },
  { story: "chats-chatview--steps", size: "desktop" },
  // An agent's install, from the card a new chat shows while none is installed.
  ...[
    "agents",
    "not-installed",
    "existing-program",
    "downloading",
    "starting",
    "ready",
    "failed",
    "program-missing",
    "canceled",
    "above-message-box",
  ].map((state): Shot => ({ story: `chats-agentinstall--${state}` })),
  // The agent menu, its faded logo chosen.
  { story: "chats-newchatchips--agents" },
  { story: "nido-workspaceshell--chat-denied-and-stopped", size: "desktop" },
  { story: "nido-workspaceshell--chat-markdown", size: "desktop" },
  { story: "nido-workspaceshell--chat-code", size: "desktop" },
  { story: "nido-workspaceshell--chat-other-code", size: "desktop" },
  { story: "nido-workspaceshell--chat-long-code", size: "desktop" },
  { story: "nido-workspaceshell--chat-long-code-opened", size: "desktop" },
  { story: "nido-listviews--explorer", size: "desktop" },
  { story: "nido-listviews--pages", size: "desktop" },
  { story: "nido-contentstable--default", size: "desktop" },
  { story: "nido-contentsgrid--default", size: "desktop" },
  { story: "nido-pagemode--syntax-tour", size: "desktop" },
  { story: "nido-pagemode--code-blocks", size: "desktop" },
  { story: "nido-pagemode--code-blocks", size: "phone" },
  { story: "nido-detailsview--with-problem", size: "desktop" },
  { story: "nido-emptytabspanel--default", size: "desktop" },

  // Settings
  { story: "settings-settingswindow--general", size: "desktop" },
  { story: "settings-settingswindow--appearance", size: "desktop" },
  { story: "settings-settingswindow--editor", size: "desktop" },
  { story: "settings-settingswindow--files", size: "desktop" },
  { story: "settings-settingswindow--features", size: "desktop" },
  { story: "settings-settingswindow--about", size: "desktop" },

  // Small and Large, in Luma, Rhea and Vega: the whole app on a desktop and a phone.
  ...(["luma", "rhea", "vega"] as const).flatMap((template) =>
    (["small", "large"] as const).flatMap((sizeSetting): Shot[] => [
      { story: "nido-workspaceshell--open-folder", size: "desktop", template, sizeSetting },
      { story: "nido-workspaceshell--nest-top", size: "phone", template, sizeSetting },
    ]),
  ),
  // The Size row, at Normal and Large.
  { story: "settings-settingswindow--appearance-size", size: "desktop" },
  { story: "settings-settingswindow--appearance-size", size: "desktop", sizeSetting: "large" },

  // Phone size
  { story: "nido-workspaceshell--nest-top", size: "phone" },
  { story: "nido-workspaceshell--item-details-on-phone", size: "phone" },
  { story: "nido-workspaceshell--chat-asking-on-phone", size: "phone" },
  { story: "nido-workspaceshell--chat-answered-on-phone", size: "phone" },
  { story: "nido-workspaceshell--chat-steps-on-phone", size: "phone" },
  { story: "chats-chatview--steps-on-phone", size: "phone" },
  ...[
    "agents-on-phone",
    "not-installed-on-phone",
    "downloading-on-phone",
    "starting-on-phone",
    "ready-on-phone",
    "failed-on-phone",
    "above-message-box-on-phone",
  ].map((state): Shot => ({ story: `chats-agentinstall--${state}`, size: "phone" })),
  { story: "nido-workspaceshell--chat-denied-and-stopped-on-phone", size: "phone" },
  { story: "nido-workspaceshell--chat-markdown-on-phone", size: "phone" },
  { story: "nido-workspaceshell--chat-code-on-phone", size: "phone" },
  { story: "nido-workspaceshell--chat-other-code-on-phone", size: "phone" },
  { story: "nido-workspaceshell--chat-long-code-on-phone", size: "phone" },
  { story: "nido-workspaceshell--chat-long-code-opened-on-phone", size: "phone" },
  { story: "settings-settingswindow--general", size: "phone" },
  { story: "ui-activitybar--phone", size: "phone" },
  { story: "nido-breadcrumbs--deep-path-phone", size: "phone" },
  { story: "nido-emptytabspanel--three-buttons-at-phone-width", size: "phone" },
  { story: "nido-upload-uploadclashdialog--phone", size: "phone" },
  { story: "nido-upload-addbutton--phone", size: "phone" },
  { story: "nido-workspaceshell--sidebar-overlay", size: "phone" },
  { story: "nido-apptabs--default", size: "phone" },
  { story: "nido-contentstable--default", size: "phone" },
  { story: "nido-contentsgrid--default", size: "phone" },
];
